import assert from "node:assert/strict";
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
