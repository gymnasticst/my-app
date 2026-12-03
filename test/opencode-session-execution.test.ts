import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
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

    const repeatedStart = yield* store.startExecution(session.id);
    assert.equal(repeatedStart?.time.busy, started?.time.busy);
    const succeeded = yield* store.succeedExecution(session.id);
    assert.equal(succeeded?.time.busy, undefined);
    assert.ok(succeeded?.time.idle);
    assert.equal(succeeded?.outcome, "succeeded");

    const repeatedSuccess = yield* store.succeedExecution(session.id);
    assert.equal(repeatedSuccess?.outcome, "succeeded");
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
