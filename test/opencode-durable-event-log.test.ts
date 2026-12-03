import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect } from "effect";
import { SessionID } from "../packages/schema/src/session-id.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import * as DurableEventLog from "../packages/core/src/event-log.js";

test("durable event log assigns per-aggregate sequences and emits a replay watermark", async () => {
  const sessionID = SessionID.create();
  const program = Effect.gen(function* () {
    const log = yield* DurableEventLog.Service;
    const first = yield* log.append(SessionEvent.Renamed, { sessionID, title: "First title" }, { created: 100 });
    const second = yield* log.append(SessionEvent.Execution.Started, { sessionID }, { created: 200 });

    assert.equal(first.durable.seq, 0);
    assert.equal(second.durable.seq, 1);
    assert.equal(first.durable.aggregateID, sessionID);
    assert.equal(yield* log.latest(sessionID), 1);

    const replay = yield* log.read({ aggregateID: sessionID });
    assert.deepEqual(replay.events.map((event) => event.type), [
      SessionEvent.Renamed.type,
      SessionEvent.Execution.Started.type,
    ]);
    assert.deepEqual(replay.events.map((event) => event.durable.seq), [0, 1]);
    assert.equal(replay.synced.type, "log.synced");
    assert.equal(replay.synced.aggregateID, sessionID);
    assert.equal(replay.synced.seq, 1);

    const afterFirst = yield* log.read({ aggregateID: sessionID, after: 0 });
    assert.equal(afterFirst.events.length, 1);
    assert.equal(afterFirst.events[0]?.id, second.id);
    assert.equal(afterFirst.synced.seq, 1);
    yield* log.close();
  });

  await Effect.runPromise(Effect.provide(program, DurableEventLog.layer()));
});

test("durable event log persists and validates replay across process restarts", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-durable-event-log-"));
  const path = join(directory, "events.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sessionID = SessionID.create();

  const write = Effect.gen(function* () {
    const log = yield* DurableEventLog.Service;
    yield* log.append(SessionEvent.Renamed, { sessionID, title: "Persisted" }, { created: 1234 });
    yield* log.close();
  });
  await Effect.runPromise(Effect.provide(write, DurableEventLog.layer({ path })));

  const read = Effect.gen(function* () {
    const log = yield* DurableEventLog.Service;
    const result = yield* log.read({ aggregateID: sessionID });
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0]?.created, 1234);
    assert.equal(result.events[0]?.data.title, "Persisted");
    assert.equal(result.synced.seq, 0);
    yield* log.close();
  });
  await Effect.runPromise(Effect.provide(read, DurableEventLog.layer({ path })));
});

test("durable event log rejects invalid cursors and empty aggregate IDs", async () => {
  const program = Effect.gen(function* () {
    const log = yield* DurableEventLog.Service;
    const invalidCursor = yield* Effect.exit(log.read({ aggregateID: "ses_invalid", after: -2 }));
    assert.equal(invalidCursor._tag, "Failure");
    const invalidAggregate = yield* Effect.exit(log.append(SessionEvent.Renamed, {
      sessionID: "" as SessionID,
      title: "Invalid",
    }));
    assert.equal(invalidAggregate._tag, "Failure");
    yield* log.close();
  });
  await Effect.runPromise(Effect.provide(program, DurableEventLog.layer()));
});
