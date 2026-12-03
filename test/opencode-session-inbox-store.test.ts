import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionInbox } from "../packages/schema/src/session-inbox.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import * as SessionStore from "../packages/core/src/session/store.js";

const now = Date.now();

const checkpointItem = () => Schema.decodeUnknownSync(SessionInbox.Item)({
  type: "compaction",
  delivery: "queue",
  payload: {},
});
function fixture(id: string): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make(id),
    projectID: "global",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: now, updated: now },
    location: { directory: "/tmp/codeagent-session-inbox" },
    title: "Inbox fixture",
  });
}

test("session inbox persists ordered admissions and keeps the first payload for duplicate IDs", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-inbox-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_inbox_store"));
    const userID = SessionMessage.ID.create();
    const user = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "user",
      delivery: "queue",
      payload: { text: "first admitted prompt", files: [], agents: [], skills: [] },
    });
    const admitted = yield* store.admitInbox(session.id, userID, user);
    assert.equal(admitted.type, "user");
    assert.equal(admitted.payload.text, "first admitted prompt");

    const duplicate = yield* store.admitInbox(session.id, userID, {
      ...user,
      payload: { ...user.payload, text: "must not replace the first admission" },
    });
    assert.equal(duplicate.type, "user");
    assert.equal(duplicate.payload.text, "first admitted prompt");

    const syntheticID = SessionMessage.ID.create();
    const synthetic = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "synthetic",
      delivery: "steer",
      payload: { text: "steered context", description: "test marker" },
    });
    const second = yield* store.admitInbox(session.id, syntheticID, synthetic);
    assert.equal(second.type, "synthetic");

    const pending = yield* store.listInbox(session.id);
    assert.deepEqual(pending.map((item) => item.id), [userID, syntheticID]);
    assert.deepEqual(pending.map((item) => item.delivery), ["queue", "steer"]);
    assert.deepEqual((yield* store.events(session.id)).map((event) => event.type), [
      "session.created",
      "session.inbox.enqueued",
      "session.inbox.enqueued",
    ]);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer({ path })));
});

test("session inbox rejects orphan admissions and cascades pending rows on deletion", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const missing = Session.ID.make("ses_inbox_missing");
    const item = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "synthetic",
      delivery: "queue",
      payload: { text: "orphan" },
    });
    const orphan = yield* Effect.exit(store.admitInbox(missing, SessionMessage.ID.create(), item));
    assert.equal(orphan._tag, "Failure");

    const session = yield* store.create(fixture("ses_inbox_delete"));
    yield* store.admitInbox(session.id, SessionMessage.ID.create(), item);
    assert.equal((yield* store.listInbox(session.id)).length, 1);
    assert.equal(yield* store.delete(session.id), true);
    assert.deepEqual(yield* store.listInbox(session.id), []);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("session inbox cancellation and delivery changes replay from the durable event log", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-inbox-replay-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const firstRun = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_inbox_replay"));
    const retainedID = SessionMessage.ID.create();
    const retained = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "user",
      delivery: "queue",
      payload: { text: "retained after replay", files: [], agents: [], skills: [] },
    });
    yield* store.admitInbox(session.id, retainedID, retained);
    assert.equal(yield* store.setInboxDelivery(session.id, retainedID, "steer"), true);
    assert.equal(yield* store.setInboxDelivery(session.id, retainedID, "steer"), true);

    const cancelledID = SessionMessage.ID.create();
    const cancelled = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "synthetic",
      delivery: "queue",
      payload: { text: "must stay cancelled" },
    });
    yield* store.admitInbox(session.id, cancelledID, cancelled);
    assert.equal(yield* store.cancelInbox(session.id, cancelledID), true);
    assert.equal(yield* store.cancelInbox(session.id, cancelledID), false);
    assert.deepEqual((yield* store.listInbox(session.id)).map((item) => item.id), [retainedID]);
    const versions = (yield* store.events(session.id)).map((event) => event.aggregateVersion);
    assert.deepEqual(versions, [1, 2, 3, 4, 5]);
    yield* store.close();
    return { sessionID: session.id, retainedID };
  });

  const identifiers = await Effect.runPromise(Effect.provide(firstRun, SessionStore.layer({ path })));
  const database = new DatabaseSync(path);
  database.prepare("DELETE FROM session_inbox WHERE session_id = ?").run(identifiers.sessionID);
  database.close();

  const secondRun = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const restored = yield* store.rebuildInbox(identifiers.sessionID);
    assert.deepEqual(restored.map((item) => item.id), [identifiers.retainedID]);
    assert.equal(restored[0]?.delivery, "steer");
    assert.equal(restored[0]?.type, "user");
    if (restored[0]?.type === "user") assert.equal(restored[0].payload.text, "retained after replay");
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(secondRun, SessionStore.layer({ path })));
});

test("inbox promotion follows steer and queue boundaries and projects visible messages", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_inbox_promote"));

    const queuedID = SessionMessage.ID.create();
    const queued = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "user",
      delivery: "queue",
      payload: { text: "queued prompt", files: [], agents: [], skills: [] },
    });
    yield* store.admitInbox(session.id, queuedID, queued);

    const steeredID = SessionMessage.ID.create();
    const steered = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "synthetic",
      delivery: "steer",
      payload: { text: "steered context", description: "before next model call" },
    });
    yield* store.admitInbox(session.id, steeredID, steered);

    const steerBoundary = yield* store.inboxBoundary(session.id, "steer");
    assert.deepEqual(steerBoundary, { _tag: "Promote", items: [{ id: steeredID, type: "synthetic", delivery: "steer" }] });
    assert.equal(yield* store.promoteInbox(session.id, "steer"), 1);
    assert.deepEqual((yield* store.listInbox(session.id)).map((item) => item.id), [queuedID]);

    assert.equal(yield* store.promoteInbox(session.id, "input"), 1);
    assert.deepEqual(yield* store.listInbox(session.id), []);
    const messages = yield* store.messages({ sessionID: session.id, order: "asc" });
    assert.deepEqual(messages.map((message) => message.id), [steeredID, queuedID]);
    assert.deepEqual(messages.map((message) => message.type), ["synthetic", "user"]);
    assert.equal(messages[0]?.type === "synthetic" ? messages[0].text : undefined, "steered context");
    assert.equal(messages[1]?.type === "user" ? messages[1].text : undefined, "queued prompt");

    const retry = yield* store.admitInbox(session.id, queuedID, {
      ...queued,
      payload: { ...queued.payload, text: "duplicate retry must not replace the delivered message" },
    });
    assert.equal(retry.type, "user");
    assert.equal(retry.payload.text, "queued prompt");
    assert.deepEqual(yield* store.listInbox(session.id), []);
    assert.equal((yield* store.messages({ sessionID: session.id, order: "asc" })).length, 2);
    const conflictingRetry = yield* Effect.exit(store.admitInbox(session.id, queuedID, checkpointItem()));
    assert.equal(conflictingRetry._tag, "Failure");

    const checkpointID = SessionMessage.ID.create();
    const checkpoint = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "compaction",
      delivery: "steer",
      payload: {},
    });
    yield* store.admitInbox(session.id, checkpointID, checkpoint);
    const controlBoundary = yield* store.inboxBoundary(session.id, "input");
    assert.equal(controlBoundary._tag, "Control");
    assert.equal(yield* store.promoteInbox(session.id, "input"), undefined);
    assert.deepEqual((yield* store.listInbox(session.id)).map((item) => item.id), [checkpointID]);

    const delivered = (yield* store.events(session.id)).filter((event) => event.type === "session.inbox.delivered");
    assert.deepEqual(delivered.map((event) => (event.data as { inboxID: string }).inboxID), [steeredID, queuedID]);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("concurrent inbox promotions deliver a pending prompt exactly once", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_inbox_concurrent"));
    const id = SessionMessage.ID.create();
    const item = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "user",
      delivery: "queue",
      payload: { text: "deliver once", files: [], agents: [], skills: [] },
    });
    yield* store.admitInbox(session.id, id, item);

    const results = yield* Effect.all(
      [store.promoteInbox(session.id, "input"), store.promoteInbox(session.id, "input")],
      { concurrency: "unbounded" },
    );
    assert.deepEqual([...results].sort(), [0, 1]);
    const messages = yield* store.messages({ sessionID: session.id, order: "asc" });
    assert.deepEqual(messages.map((message) => message.id), [id]);
    const delivered = (yield* store.events(session.id)).filter((event) => event.type === "session.inbox.delivered");
    assert.equal(delivered.length, 1);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("move controls update the session projection before explicit control acknowledgement", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture("ses_inbox_move"));
    const moveID = SessionMessage.ID.create();
    const move = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "move",
      delivery: "steer",
      payload: {
        location: { directory: "/tmp/codeagent-session-inbox/next" },
        projectID: "global",
        subpath: "packages/core",
      },
    });
    yield* store.admitInbox(session.id, moveID, move);

    const boundary = yield* store.inboxBoundary(session.id, "steer");
    assert.equal(boundary._tag, "Control");
    if (boundary._tag === "Control") assert.equal(boundary.item.type, "move");

    const updated = yield* store.move(session.id, move.payload);
    assert.equal(updated?.location.directory, "/tmp/codeagent-session-inbox/next");
    assert.equal(updated?.subpath, "packages/core");
    assert.equal(yield* store.completeInboxControl(session.id, moveID), true);
    assert.equal(yield* store.completeInboxControl(session.id, moveID), false);

    const checkpointID = SessionMessage.ID.create();
    const checkpoint = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "compaction",
      delivery: "steer",
      payload: {},
    });
    yield* store.admitInbox(session.id, checkpointID, checkpoint);
    assert.equal(yield* store.completeInboxControl(session.id, checkpointID), true);

    const promptID = SessionMessage.ID.create();
    const prompt = Schema.decodeUnknownSync(SessionInbox.Item)({
      type: "user",
      delivery: "queue",
      payload: { text: "not a control", files: [], agents: [], skills: [] },
    });
    yield* store.admitInbox(session.id, promptID, prompt);
    assert.equal(yield* store.completeInboxControl(session.id, promptID), false);

    const replayedSession = yield* store.rebuild(session.id);
    assert.equal(replayedSession?.location.directory, "/tmp/codeagent-session-inbox/next");
    assert.equal(replayedSession?.subpath, "packages/core");
    const pending = yield* store.rebuildInbox(session.id);
    assert.deepEqual(pending.map((item) => item.id), [promptID]);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});
