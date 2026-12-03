import assert from "node:assert/strict";
import test from "node:test";
import { DateTime, Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import * as SessionStore from "../packages/core/src/session/store.js";

const now = Date.now();

function fixture(): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make("ses_store_test"),
    projectID: "global",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: now, updated: now },
    location: { directory: "/tmp/codeagent-session-store" },
    title: "Initial title",
  });
}

test("session store persists validated sessions and ordered messages", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture());
    assert.equal((yield* store.get(session.id))?.title, "Initial title");

    const userMessage = {
      id: SessionMessage.ID.create(),
      time: { created: DateTime.makeUnsafe(now) },
      text: "Persist this message",
      files: [],
      agents: [],
      skills: [],
      type: "user" as const,
    };
    yield* store.appendMessage(session.id, userMessage);
    const messages = yield* store.messages({ sessionID: session.id, order: "asc" });
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.type, "user");

    const events = yield* store.events(session.id);
    assert.deepEqual(events.map((event) => [event.aggregateVersion, event.type]), [
      [1, "session.created"],
    ]);
    yield* store.close();
  }));

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("session store appends aggregate events atomically when a session is renamed", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture());
    const renamed = yield* store.rename(session.id, "Updated title");
    assert.equal(renamed?.title, "Updated title");

    const events = yield* store.events(session.id);
    assert.deepEqual(events.map((event) => [event.aggregateVersion, event.type]), [
      [1, "session.created"],
      [2, "session.renamed"],
    ]);
    yield* store.close();
  }));

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("session store returns no session for unknown IDs and rejects orphan messages", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const missing = Session.ID.make("ses_missing");
    assert.equal(yield* store.get(missing), undefined);
    const failure = yield* Effect.exit(store.appendMessage(missing, {
      id: SessionMessage.ID.create(),
      time: { created: now },
      text: "orphan",
      files: [],
      agents: [],
      skills: [],
      type: "user",
    }));
    assert.equal(failure._tag, "Failure");
    yield* store.close();
  }));

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("session messages support stable forward and backward cursor pagination", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture());
    const ids: SessionMessage.ID[] = [];

    for (const text of ["first", "second", "third", "fourth"]) {
      const message = {
        id: SessionMessage.ID.create(),
        time: { created: DateTime.makeUnsafe(now) },
        text,
        files: [],
        agents: [],
        skills: [],
        type: "user" as const,
      };
      ids.push(message.id);
      yield* store.appendMessage(session.id, message);
    }

    const firstPage = yield* store.messages({ sessionID: session.id, order: "asc", limit: 2 });
    assert.deepEqual(firstPage.map((message) => message.id), ids.slice(0, 2));

    const nextPage = yield* store.messages({
      sessionID: session.id,
      order: "asc",
      limit: 2,
      cursor: { id: ids[1]!, direction: "next" },
    });
    assert.deepEqual(nextPage.map((message) => message.id), ids.slice(2));

    const previousPage = yield* store.messages({
      sessionID: session.id,
      order: "asc",
      limit: 2,
      cursor: { id: ids[2]!, direction: "previous" },
    });
    assert.deepEqual(previousPage.map((message) => message.id), ids.slice(0, 2));

    const newestFirst = yield* store.messages({ sessionID: session.id, limit: 2 });
    assert.deepEqual(newestFirst.map((message) => message.id), ids.slice(-2).reverse());

    const missingCursor = yield* store.messages({
      sessionID: session.id,
      order: "asc",
      cursor: { id: SessionMessage.ID.create(), direction: "next" },
    });
    assert.deepEqual(missingCursor, []);
    yield* store.close();
  }));

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});
