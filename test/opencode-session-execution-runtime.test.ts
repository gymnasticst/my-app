import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Deferred, Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import * as SessionStore from "../packages/core/src/session/store.js";
import * as SessionRunner from "../packages/core/src/session/runner/index.js";
import { make as makeExecutionRuntime } from "../packages/core/src/session/execution-runtime.js";

const now = Date.now();

function fixture(id: string): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make(id),
    projectID: "global",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: now, updated: now },
    location: { directory: "/tmp/codeagent-session-execution-runtime" },
    title: "Execution runtime fixture",
  });
}

test("execution runtime commits started and succeeded around the runner", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_runtime_success"));
    let drains = 0;
    const runtime = yield* makeExecutionRuntime({
      store,
      runner: {
        drain: ({ at, promotable }) =>
          Effect.sync(() => {
            drains += 1;
            assert.equal(at?._tag, "Fresh");
            if (at?._tag === "Fresh") assert.equal(at.forced, true);
            assert.equal(promotable, "input");
            return SessionRunner.DrainResult.Complete({});
          }),
      },
    });

    yield* runtime.run(session.id);
    const completed = yield* store.get(session.id);
    assert.equal(completed?.outcome, "succeeded");
    assert.equal(completed?.time.busy, undefined);
    assert.ok(completed?.time.idle);
    assert.equal(drains, 1);
    assert.deepEqual(yield* runtime.claims, []);
    assert.deepEqual((yield* store.events(session.id)).map((event) => event.type), [
      SessionEvent.Created.type,
      SessionEvent.Execution.Started.type,
      SessionEvent.Execution.Succeeded.type,
    ]);
    yield* store.close();
  }));

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("execution runtime persists typed runner failures", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_runtime_failure"));
    const runtime = yield* makeExecutionRuntime({
      store,
      runner: {
        drain: () => Effect.fail({ type: "ProviderError", message: "provider unavailable", status: 503 }),
      },
    });

    const result = yield* Effect.exit(runtime.run(session.id));
    assert.equal(result._tag, "Failure");
    const failed = yield* store.get(session.id);
    assert.equal(failed?.outcome, "failed");
    assert.equal(failed?.time.busy, undefined);
    assert.ok(failed?.time.idle);
    assert.deepEqual(yield* runtime.claims, []);
    yield* store.close();
  }));

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("execution runtime resumes shutdown-retained claims after process restart", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-runtime-resume-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const firstRun = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_runtime_resume"));
    const draining = yield* Deferred.make<void>();
    const runtime = yield* makeExecutionRuntime({
      store,
      runner: {
        drain: () => Deferred.succeed(draining, undefined).pipe(
          Effect.andThen(Effect.never),
        ),
      },
    });
    yield* runtime.wake(session.id);
    yield* Deferred.await(draining);
    assert.equal(yield* runtime.interrupt(session.id, "shutdown"), true);
    yield* runtime.awaitIdle(session.id);
    assert.deepEqual((yield* runtime.claims).map((claim) => claim.generation), [1]);
    const interrupted = yield* store.get(session.id);
    assert.equal(interrupted?.outcome, "interrupted");
    yield* store.close();
    return session.id;
  }));
  const sessionID = await Effect.runPromise(Effect.provide(firstRun, SessionStore.layer({ path })));

  const secondRun = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const runtime = yield* makeExecutionRuntime({
      store,
      runner: {
        drain: () => Effect.succeed(SessionRunner.DrainResult.Complete({})),
      },
    });
    assert.equal(yield* runtime.resume, 1);
    const resumed = yield* store.get(sessionID);
    assert.equal(resumed?.outcome, "succeeded");
    assert.equal(resumed?.time.busy, undefined);
    assert.deepEqual(yield* runtime.claims, []);
    yield* store.close();
  }));
  await Effect.runPromise(Effect.provide(secondRun, SessionStore.layer({ path })));
});
