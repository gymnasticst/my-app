import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { Agent } from "../packages/schema/src/agent.js";
import { Model } from "../packages/schema/src/model.js";
import { Provider } from "../packages/schema/src/provider.js";
import { Session } from "../packages/schema/src/session.js";
import { SessionError } from "../packages/schema/src/session-error.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import type * as Bus from "../packages/core/src/bus.js";
import * as ModelRetry from "../packages/core/src/model-retry.js";
import * as SessionRunnerRetry from "../packages/core/src/session/runner/retry.js";

const sessionID = Session.ID.make("ses_retry_policy");
const agentID = Agent.ID.make("build");
const model = Model.Ref.make({
  providerID: Provider.ID.make("openai"),
  id: Model.ID.make("gpt-4o"),
});
const sessionError = { type: "ProviderError", message: "provider unavailable" } as SessionError.Error;

test("retry-after is bounded to fifteen minutes and ignores unrelated failures", () => {
  const rateLimit: ModelRetry.AIError = {
    reason: { _tag: "RateLimit", retryAfterMs: 60 * 60 * 1000 },
  };
  const transport: ModelRetry.AIError = {
    reason: { _tag: "Transport", code: "ECONNRESET" },
  };
  assert.equal(ModelRetry.retryAfter({ cause: rateLimit, retry: true }), 15 * 60 * 1000);
  assert.equal(ModelRetry.retryAfter({ cause: transport, retry: true }), undefined);
});

test("unreachable network failures use the dedicated host-path classification", () => {
  for (const code of ["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN"]) {
    assert.equal(ModelRetry.isUnreachable({ reason: { _tag: "Transport", code } }), true);
  }
  assert.equal(ModelRetry.isUnreachable({ reason: { _tag: "Transport", code: "ECONNREFUSED" } }), false);
  assert.equal(ModelRetry.isUnreachable({ reason: { _tag: "RateLimit" } }), false);
});

test("one-shot retries only accept provider failures that clearly were not run", () => {
  assert.equal(ModelRetry.notRun({ retryHint: true, reason: { _tag: "Transport" } }), true);
  assert.equal(ModelRetry.notRun({ retryHint: false, reason: { _tag: "RateLimit" } }), false);
  assert.equal(ModelRetry.notRun({ reason: { _tag: "RateLimit" } }), true);
  assert.equal(ModelRetry.notRun({ reason: { _tag: "ProviderInternal", http: { status: 503 } } }), true);
  assert.equal(ModelRetry.notRun({ reason: { _tag: "ProviderInternal", http: { status: 529 } } }), true);
  assert.equal(ModelRetry.notRun({ reason: { _tag: "ProviderInternal", http: { status: 500 } } }), false);
  assert.equal(ModelRetry.notRun({ reason: { _tag: "Transport", delivery: "not-sent" } }), true);
  assert.equal(ModelRetry.notRun({ reason: { _tag: "Transport", code: "ECONNREFUSED" } }), true);
  assert.equal(ModelRetry.notRun({ reason: { _tag: "Transport", code: "Timeout" } }), false);
});

test("general retry policy caps timed-out provider calls after three retries", async () => {
  const decisions = await Effect.runPromise(Effect.gen(function* () {
    const decide = yield* ModelRetry.policy(() => true);
    const values: Array<ModelRetry.Decision | undefined> = [];
    for (let index = 0; index < 4; index++) {
      values.push(yield* decide({
        cause: { reason: { _tag: "Transport", code: "Timeout" } },
        retry: true,
      }));
    }
    return values;
  }));
  assert.deepEqual(decisions.map((decision) => decision?.retry), [true, true, true, false]);
  assert.deepEqual(decisions.map((decision) => decision?.attempt), [2, 3, 4, 5]);
});

test("unreachable network policy is independent from the general retry counter", async () => {
  const decisions = await Effect.runPromise(Effect.gen(function* () {
    const decide = yield* ModelRetry.policy(() => true);
    const values: Array<ModelRetry.Decision | undefined> = [];
    for (let index = 0; index < 11; index++) {
      values.push(yield* decide({
        cause: { reason: { _tag: "Transport", code: "ENETUNREACH" } },
        retry: true,
      }));
    }
    return values;
  }));
  assert.equal(decisions.every((decision) => decision?.retry === true), true);
  assert.ok(decisions.every((decision) => (decision?.delay ?? 0) <= 30_000));
});

test("session retry hook can veto a provider retry", async () => {
  let observed: SessionRunnerRetry.RetryHookEvent | undefined;
  const result = await Effect.runPromise(Effect.gen(function* () {
    const decide = yield* SessionRunnerRetry.policy(sessionID, () => true);
    return yield* decide({
      cause: { reason: { _tag: "RateLimit" } },
      error: sessionError,
      agent: agentID,
      model,
      retry: true,
      hook: (event) => Effect.sync(() => {
        observed = event;
        event.decision = { retry: false };
      }),
    });
  }));
  assert.deepEqual(result, { retry: false });
  assert.equal(observed?.sessionID, sessionID);
  assert.equal(observed?.attempt, 2);
  assert.deepEqual(observed?.decision, { retry: false });
});

test("session retry wait persists a durable schedule event before sleeping", async () => {
  const events: Array<{ readonly sessionID: Session.ID; readonly assistantMessageID: SessionMessage.ID; readonly attempt: number; readonly at: number; readonly error: SessionError.Error }> = [];
  const bus = {
    publish: (_event: unknown, payload: (typeof events)[number]) => Effect.sync(() => { events.push(payload); }),
  } as unknown as Bus.Interface;
  const assistantMessageID = SessionMessage.ID.make("msg_retry_assistant");

  await Effect.runPromise(Effect.gen(function* () {
    const retry = yield* SessionRunnerRetry.make(bus, sessionID, () => true);
    yield* retry.wait({
      decision: { retry: true, attempt: 3, delay: 0 },
      assistantMessageID,
      error: sessionError,
    });
  }));

  assert.equal(events.length, 1);
  assert.equal(events[0].sessionID, sessionID);
  assert.equal(events[0].assistantMessageID, assistantMessageID);
  assert.equal(events[0].attempt, 3);
  assert.ok(events[0].at > 0);
  assert.equal(events[0].error, sessionError);
  assert.equal(SessionEvent.RetryScheduled.type, "session.retry.scheduled");
});
