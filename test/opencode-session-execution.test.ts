import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import * as ExecutionRuntime from "../packages/core/src/session/execution-runtime.js";
import * as SessionRunner from "../packages/core/src/session/runner/index.js";
import * as SessionStore from "../packages/core/src/session/store.js";

const now = Date.now();

function fixture(id: string): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make(id),
    projectID: "global",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: now, updated: now },
    location: { directory: "/tmp/codeagent-session-execution" },
    title: "Execution fixture",
  });
}

test("execution start and success are durable, idempotent and replayable", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-execution-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const setup = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_execution_success"));
    const started = yield* store.startExecution(session.id);
    assert.ok(started?.time.busy);
    assert.equal(started?.outcome, undefined);
    assert.deepEqual((yield* store.listExecutionClaims()).map((claim) => ({
      sessionID: claim.sessionID,
      generation: claim.generation,
    })), [{ sessionID: session.id, generation: 1 }]);

    const repeatedStart = yield* store.startExecution(session.id);
    assert.deepEqual(repeatedStart?.time.busy, started?.time.busy);
    const succeeded = yield* store.succeedExecution(session.id);
    assert.equal(succeeded?.time.busy, undefined);
    assert.ok(succeeded?.time.idle);
    assert.equal(succeeded?.outcome, "succeeded");

    const repeatedSuccess = yield* store.succeedExecution(session.id);
    assert.equal(repeatedSuccess?.outcome, "succeeded");
    assert.deepEqual(yield* store.listExecutionClaims(), []);
    const events = yield* store.events(session.id);
    assert.deepEqual(events.map((event) => event.type), [
      SessionEvent.Created.type,
      SessionEvent.Execution.Started.type,
      SessionEvent.Execution.Succeeded.type,
    ]);
    yield* store.close();
    return session.id;
  });

  const sessionID = await Effect.runPromise(Effect.provide(setup, SessionStore.layer({ path })));
  const database = new DatabaseSync(path);
  database.prepare("UPDATE sessions SET payload = ? WHERE id = ?").run("{}", sessionID);
  database.close();

  const replay = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const rebuilt = yield* store.rebuild(sessionID);
    assert.equal(rebuilt?.outcome, "succeeded");
    assert.equal(rebuilt?.time.busy, undefined);
    assert.ok(rebuilt?.time.idle);
    assert.ok(rebuilt?.time.updated);
    yield* store.close();
  });
  await Effect.runPromise(Effect.provide(replay, SessionStore.layer({ path })));
});

test("execution failure and interruption settle busy state with explicit outcomes", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const failedSession = yield* store.create(fixture("ses_execution_failed"));
    yield* store.startExecution(failedSession.id);
    const failed = yield* store.failExecution(failedSession.id, {
      type: "ProviderError",
      message: "provider failed",
      status: 503,
      retryAfterMs: 1000,
    });
    assert.equal(failed?.outcome, "failed");
    assert.equal(failed?.time.busy, undefined);
    assert.ok(failed?.time.idle);
    assert.deepEqual(yield* store.listExecutionClaims(), []);

    const interruptedSession = yield* store.create(fixture("ses_execution_interrupted"));
    yield* store.startExecution(interruptedSession.id);
    const interrupted = yield* store.interruptExecution(interruptedSession.id, "shutdown");
    assert.equal(interrupted?.outcome, "interrupted");
    assert.equal(interrupted?.time.busy, undefined);
    assert.ok(interrupted?.time.idle);

    const missing = yield* store.startExecution(Session.ID.make("ses_execution_missing"));
    assert.equal(missing, undefined);

    const failedEvents = yield* store.events(failedSession.id);
    assert.deepEqual(failedEvents.map((event) => event.type), [
      SessionEvent.Created.type,
      SessionEvent.Execution.Started.type,
      SessionEvent.Execution.Failed.type,
    ]);
    const interruptedEvents = yield* store.events(interruptedSession.id);
    assert.deepEqual(interruptedEvents.map((event) => event.type), [
      SessionEvent.Created.type,
      SessionEvent.Execution.Started.type,
      SessionEvent.Execution.Interrupted.type,
    ]);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});


test("shutdown interruption preserves a durable claim across restart and resumes a new generation", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-claim-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const firstRun = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_execution_claim_restart"));
    yield* store.startExecution(session.id);
    const interrupted = yield* store.interruptExecution(session.id, "shutdown");
    assert.equal(interrupted?.outcome, "interrupted");
    assert.equal(interrupted?.time.busy, undefined);
    assert.deepEqual((yield* store.listExecutionClaims()).map((claim) => claim.generation), [1]);
    yield* store.close();
    return session.id;
  });
  const sessionID = await Effect.runPromise(Effect.provide(firstRun, SessionStore.layer({ path })));

  const secondRun = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const recovered = yield* store.listExecutionClaims();
    assert.deepEqual(recovered.map((claim) => ({ sessionID: claim.sessionID, generation: claim.generation })), [
      { sessionID, generation: 1 },
    ]);

    const resumed = yield* store.startExecution(sessionID);
    assert.ok(resumed?.time.busy);
    assert.deepEqual((yield* store.listExecutionClaims()).map((claim) => claim.generation), [2]);

    yield* store.succeedExecution(sessionID);
    assert.deepEqual(yield* store.listExecutionClaims(), []);
    const events = yield* store.events(sessionID);
    assert.deepEqual(events.map((event) => event.type), [
      SessionEvent.Created.type,
      SessionEvent.Execution.Started.type,
      SessionEvent.Execution.Interrupted.type,
      SessionEvent.Execution.Started.type,
      SessionEvent.Execution.Succeeded.type,
    ]);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(secondRun, SessionStore.layer({ path })));
});

test("concurrent execution starts create one event and one claim generation", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_execution_concurrent"));
    yield* Effect.all(
      [store.startExecution(session.id), store.startExecution(session.id)],
      { concurrency: "unbounded" },
    );
    const claims = yield* store.listExecutionClaims();
    assert.deepEqual(claims.map((claim) => claim.generation), [1]);
    const events = yield* store.events(session.id);
    assert.equal(events.filter((event) => event.type === SessionEvent.Execution.Started.type).length, 1);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("runtime recovery settles every retained claim even when one session fails", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-runtime-resume-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const failedID = Session.ID.make("ses_runtime_resume_failed");
  const succeededID = Session.ID.make("ses_runtime_resume_succeeded");

  const firstRun = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    for (const id of [failedID, succeededID]) {
      yield* store.create(fixture(id));
      yield* store.startExecution(id);
      yield* store.interruptExecution(id, "shutdown");
    }
    yield* store.close();
  });
  await Effect.runPromise(Effect.provide(firstRun, SessionStore.layer({ path })));

  const secondRun = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const positions: string[] = [];
    const runtime = yield* ExecutionRuntime.make({
      store,
      runner: {
        drain: ({ sessionID, at }) => {
          if (sessionID === failedID) {
            return Effect.fail({ type: "ProviderError", message: "simulated provider failure", status: 503, retryAfterMs: 0 });
          }
          positions.push(at?._tag ?? "Fresh");
          if (at?._tag === "Fresh") {
            return Effect.succeed(SessionRunner.DrainResult.Moved({ at: { _tag: "Continue", step: 1 } }));
          }
          if (at?._tag === "Continue") {
            return Effect.succeed(SessionRunner.DrainResult.Reloaded({ at: { _tag: "BetweenTurns" } }));
          }
          return Effect.succeed(SessionRunner.DrainResult.Complete({}));
        },
      },
    });

    const resumed = yield* Effect.exit(runtime.resume);
    assert.equal(resumed._tag, "Failure");
    assert.deepEqual(positions, ["Fresh", "Continue", "BetweenTurns"]);
    assert.equal((yield* store.get(failedID))?.outcome, "failed");
    assert.equal((yield* store.get(succeededID))?.outcome, "succeeded");
    assert.deepEqual(yield* store.listExecutionClaims(), []);
    yield* store.close();
  }));
  await Effect.runPromise(Effect.provide(secondRun, SessionStore.layer({ path })));
});
