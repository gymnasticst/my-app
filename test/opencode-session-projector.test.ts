import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import * as SessionStore from "../packages/core/src/session/store.js";
import * as SessionProjector from "../packages/core/src/session/projector.js";

const now = Date.now();

function fixture(): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make("ses_projector_test"),
    projectID: "global",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: now, updated: now },
    location: { directory: "/tmp/codeagent-session-projector" },
    title: "Initial projection",
    agent: "build",
    model: { id: "test-model", providerID: "test-provider" },
  });
}

test("session projector rebuilds metadata from ordered durable events without deleting messages", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-projector-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const setup = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture());
    const user = Schema.decodeUnknownSync(SessionMessage.User)({
      id: SessionMessage.ID.create(),
      time: { created: now },
      text: "Message survives projection rebuild",
      files: [],
      agents: [],
      skills: [],
      type: "user",
    });
    yield* store.appendMessage(session.id, user);
    yield* store.rename(session.id, "Renamed projection");
    yield* store.recordEvent(SessionEvent.AgentSelected, {
      sessionID: session.id,
      agent: "reviewer",
      previous: "build",
    });
    yield* store.recordEvent(SessionEvent.ModelSelected, {
      sessionID: session.id,
      model: { id: "replacement-model", providerID: "test-provider" },
      previous: { id: "test-model", providerID: "test-provider" },
    });
    yield* store.recordEvent(SessionEvent.MetadataUpdated, {
      sessionID: session.id,
      metadata: { source: "test" },
    });
    yield* store.recordEvent(SessionEvent.Permissions, {
      sessionID: session.id,
      permissions: [{ action: "file.read", resource: "*", effect: "allow" }],
    });
    yield* store.recordEvent(SessionEvent.Viewed, {
      sessionID: session.id,
      idle: now - 10,
    });
    yield* store.recordEvent(SessionEvent.Archived, { sessionID: session.id });
    yield* store.recordEvent(SessionEvent.Unarchived, { sessionID: session.id });
    yield* store.recordEvent(SessionEvent.UsageRecorded, {
      sessionID: session.id,
      source: "generate",
      cost: 0.25,
      tokens: { input: 12, output: 4, reasoning: 0, cache: { read: 0, write: 0 } },
    });
    yield* store.recordEvent(SessionEvent.Moved, {
      sessionID: session.id,
      location: { directory: "/tmp/codeagent-moved" },
      projectID: "global",
      subpath: "src",
    });
    yield* store.recordEvent(SessionEvent.Forked, {
      sessionID: session.id,
      parentID: Session.ID.make("ses_parent"),
      boundary: { type: "through", messageID: user.id },
    });
    yield* store.close();
    return { sessionID: session.id, messageID: user.id };
  });

  const identifiers = await Effect.runPromise(Effect.provide(setup, SessionStore.layer({ path })));

  const corrupt = new DatabaseSync(path);
  corrupt.prepare("UPDATE sessions SET payload = ? WHERE id = ?").run("{}", identifiers.sessionID);
  corrupt.close();

  const replay = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const projector = SessionProjector.make(store);
    const rebuilt = yield* projector.rebuild(identifiers.sessionID);
    assert.equal(rebuilt?.title, "Renamed projection");
    assert.equal(rebuilt?.agent, "reviewer");
    assert.equal(rebuilt?.model?.id, "replacement-model");
    assert.equal(rebuilt?.time.archived, undefined);
    assert.equal(rebuilt?.metadata?.source, "test");
    assert.equal(rebuilt?.permissions?.[0]?.effect, "allow");
    assert.equal(rebuilt?.time.viewed !== undefined, true);
    assert.equal(rebuilt?.cost, 0.25);
    assert.equal(rebuilt?.location.directory, "/tmp/codeagent-moved");
    assert.equal(rebuilt?.subpath, "src");
    assert.equal(rebuilt?.parentID, "ses_parent");
    assert.equal(rebuilt?.fork?.boundary.type, "through");

    const current = yield* store.get(identifiers.sessionID);
    assert.equal(current?.title, "Renamed projection");

    const messages = yield* store.messages({ sessionID: identifiers.sessionID, order: "asc" });
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.id, identifiers.messageID);

    const events = yield* store.events(identifiers.sessionID);
    assert.deepEqual(events.map((event) => event.aggregateVersion), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(replay, SessionStore.layer({ path })));
});

test("session deletion is durable, cascades messages, and replays into an absent projection", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-delete-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture());
    const user = Schema.decodeUnknownSync(SessionMessage.User)({
      id: SessionMessage.ID.create(),
      time: { created: now },
      text: "This message must be removed with its session",
      files: [],
      agents: [],
      skills: [],
      type: "user",
    });
    yield* store.appendMessage(session.id, user);

    assert.equal(yield* store.delete(session.id), true);
    assert.equal(yield* store.delete(session.id), false);
    assert.equal(yield* store.get(session.id), undefined);
    assert.deepEqual(yield* store.messages({ sessionID: session.id, order: "asc" }), []);

    const events = yield* store.events(session.id);
    assert.deepEqual(events.map((event) => event.type), [
      SessionEvent.Created.type,
      SessionEvent.Deleted.type,
    ]);
    assert.deepEqual(events.map((event) => event.aggregateVersion), [1, 2]);

    const projector = SessionProjector.make(store);
    assert.equal(yield* projector.rebuild(session.id), undefined);
    assert.equal(yield* store.get(session.id), undefined);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer({ path })));
});
