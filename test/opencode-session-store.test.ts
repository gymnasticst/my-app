import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DateTime, Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import * as DurableEventLog from "../packages/core/src/event-log.js";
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

test("session listing supports stable filtered cursor pagination", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const ids: Session.ID[] = [];
    for (const [index, title] of ["First session", "Second session", "Third session", "Fourth session"].entries()) {
      const timestamp = now + index;
      const session = yield* store.create({
        ...fixture(),
        id: Session.ID.make(`ses_list_page_${index}`),
        title,
        time: { created: DateTime.makeUnsafe(timestamp), updated: DateTime.makeUnsafe(timestamp) },
      });
      ids.push(session.id);
    }

    const firstPage = yield* store.list({ order: "asc", limit: 2 });
    assert.deepEqual(firstPage.map((session) => session.id), ids.slice(0, 2));

    const nextPage = yield* store.list({
      order: "asc",
      limit: 2,
      anchor: {
        id: firstPage[1]!.id,
        time: DateTime.toEpochMillis(firstPage[1]!.time.updated),
        direction: "next",
      },
    });
    assert.deepEqual(nextPage.map((session) => session.id), ids.slice(2));

    const previousPage = yield* store.list({
      order: "asc",
      limit: 2,
      anchor: {
        id: nextPage[0]!.id,
        time: DateTime.toEpochMillis(nextPage[0]!.time.updated),
        direction: "previous",
      },
    });
    assert.deepEqual(previousPage.map((session) => session.id), ids.slice(0, 2));

    const filtered = yield* store.list({ search: "third", projectID: "global" });
    assert.deepEqual(filtered.map((session) => session.id), [ids[2]]);
    yield* store.close();
  }));

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("session store and bus share one durable event log without duplicate appends", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-shared-log-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sessionID = Session.ID.make("ses_shared_log");

  const create = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    yield* store.create({ ...fixture(), id: sessionID });
    const events = yield* store.events(sessionID);
    assert.deepEqual(events.map((event) => [event.aggregateVersion, event.type]), [
      [1, SessionEvent.Created.type],
    ]);
    yield* store.close();
  });
  await Effect.runPromise(Effect.provide(create, SessionStore.layer({ path })));

  const replay = Effect.gen(function* () {
    const log = yield* DurableEventLog.Service;
    const result = yield* log.read({ aggregateID: sessionID });
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0]?.type, SessionEvent.Created.type);
    assert.equal(result.events[0]?.durable.seq, 0);
    assert.equal(result.events[0]?.location?.directory, "/tmp/codeagent-session-store");
    assert.equal(result.synced.seq, 0);
    yield* log.close();
  });
  await Effect.runPromise(Effect.provide(replay, DurableEventLog.layer({ path })));
});

test("session store migrates legacy session_events into the shared versioned event log", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-event-migration-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sessionID = Session.ID.make("ses_legacy_migration");
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE session_events (
      id TEXT PRIMARY KEY,
      aggregate_id TEXT NOT NULL,
      aggregate_version INTEGER NOT NULL,
      type TEXT NOT NULL,
      created INTEGER NOT NULL,
      payload TEXT NOT NULL,
      UNIQUE(aggregate_id, aggregate_version)
    );
  `);
  legacy.prepare(
    "INSERT INTO session_events (id, aggregate_id, aggregate_version, type, created, payload) VALUES (?, ?, ?, ?, ?, ?)",
  ).run("evt_legacy_rename", sessionID, 1, SessionEvent.Renamed.type, 1234, JSON.stringify({
    sessionID,
    title: "Migrated title",
  }));
  legacy.close();

  const migrate = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const events = yield* store.events(sessionID);
    assert.equal(events.length, 1);
    assert.equal(events[0]?.aggregateVersion, 1);
    assert.equal(events[0]?.data.title, "Migrated title");
    yield* store.close();
  });
  await Effect.runPromise(Effect.provide(migrate, SessionStore.layer({ path })));

  const database = new DatabaseSync(path);
  const oldTable = database.prepare(
    "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'session_events'",
  ).get();
  assert.equal(oldTable, undefined);
  database.close();

  const replay = Effect.gen(function* () {
    const log = yield* DurableEventLog.Service;
    const result = yield* log.read({ aggregateID: sessionID });
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0]?.id, "evt_legacy_rename");
    assert.equal(result.events[0]?.durable.seq, 0);
    yield* log.close();
  });
  await Effect.runPromise(Effect.provide(replay, DurableEventLog.layer({ path })));
});
