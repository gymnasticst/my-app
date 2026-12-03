import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import * as SessionStore from "../packages/core/src/session/store.js";
import * as SessionHistory from "../packages/core/src/session/history.js";

const now = Date.now();

function fixture(): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make("ses_history_test"),
    projectID: "global",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: now, updated: now },
    location: { directory: "/tmp/codeagent-session-history" },
    title: "History fixture",
  });
}

test("session history loads ordered messages and builds a settled preview", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const history = SessionHistory.make(store);
    const session = yield* store.create(fixture());

    const user = Schema.decodeUnknownSync(SessionMessage.User)({
      id: SessionMessage.ID.create(),
      time: { created: now },
      text: "First prompt",
      files: [],
      agents: [],
      skills: [],
      type: "user",
    });
    const synthetic = Schema.decodeUnknownSync(SessionMessage.Synthetic)({
      id: SessionMessage.ID.create(),
      time: { created: now + 1 },
      text: "Compacted context marker",
      type: "synthetic",
    });
    const assistant = Schema.decodeUnknownSync(SessionMessage.Assistant)({
      id: SessionMessage.ID.create(),
      time: { created: now + 2 },
      type: "assistant",
      agent: "build",
      model: { id: "test-model", providerID: "test-provider" },
      content: [],
    });

    yield* store.appendMessage(session.id, user);
    yield* store.appendMessage(session.id, synthetic);
    yield* store.appendMessage(session.id, assistant);

    const loaded = yield* history.load(session.id);
    assert.deepEqual(loaded.map((message) => message.type), ["user", "synthetic", "assistant"]);

    const preview = yield* history.preview(session.id);
    assert.deepEqual(preview.map((message) => message.type), ["user", "synthetic"]);

    const markers = yield* history.synthetics(session.id);
    assert.equal(markers.length, 1);
    assert.equal(markers[0]?.text, "Compacted context marker");

    const incomplete = yield* history.incompleteAssistants(session.id);
    assert.equal(incomplete.length, 1);
    assert.equal(incomplete[0]?.id, assistant.id);

    const first = yield* history.firstUserMessage(session.id);
    assert.deepEqual(first, { id: user.id, text: "First prompt" });

    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("session store restores session, messages and aggregate sequence after SQLite reopen", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-history-"));
  const path = join(directory, "sessions.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const firstRun = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.create(fixture());
    const message = Schema.decodeUnknownSync(SessionMessage.User)({
      id: SessionMessage.ID.create(),
      time: { created: now },
      text: "Persist across process restart",
      files: [],
      agents: [],
      skills: [],
      type: "user",
    });
    yield* store.appendMessage(session.id, message);
    yield* store.rename(session.id, "Renamed before restart");
    const events = yield* store.events(session.id);
    assert.deepEqual(events.map((event) => event.aggregateVersion), [1, 2]);
    yield* store.close();
    return { sessionID: session.id, messageID: message.id };
  });

  const identifiers = await Effect.runPromise(Effect.provide(firstRun, SessionStore.layer({ path })));

  const secondRun = Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const session = yield* store.get(identifiers.sessionID);
    assert.equal(session?.title, "Renamed before restart");
    const messages = yield* store.messages({ sessionID: identifiers.sessionID, order: "asc" });
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.id, identifiers.messageID);
    assert.equal(messages[0]?.type, "user");
    const events = yield* store.events(identifiers.sessionID);
    assert.deepEqual(events.map((event) => event.aggregateVersion), [1, 2]);
    yield* store.close();
  });

  await Effect.runPromise(Effect.provide(secondRun, SessionStore.layer({ path })));
});
