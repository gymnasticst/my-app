import assert from "node:assert/strict";
import test from "node:test";
import { DateTime, Effect, Schema } from "effect";
import { Session } from "../packages/schema/src/session.js";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import * as SessionHistory from "../packages/core/src/session/history.js";
import * as SessionStore from "../packages/core/src/session/store.js";

const timestamp = DateTime.makeUnsafe(1_700_000_000_000);

const session = () => Schema.decodeUnknownSync(Session.Info)({
  id: Session.ID.make("ses_history_recent"),
  projectID: "global",
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: timestamp, updated: timestamp },
  location: { directory: "/tmp/codeagent-history-recent" },
  title: "History checkpoint",
});

const user = (id: string, text: string) => Schema.decodeUnknownSync(SessionMessage.Info)({
  id: SessionMessage.ID.make(id),
  type: "user",
  text,
  files: [],
  agents: [],
  skills: [],
  time: { created: timestamp },
});

const assistant = (id: string, text: string) => Schema.decodeUnknownSync(SessionMessage.Info)({
  id: SessionMessage.ID.make(id),
  type: "assistant",
  agent: "build",
  model: { providerID: "openai", id: "gpt-5" },
  content: [{ type: "text", text }],
  time: { created: timestamp, completed: timestamp },
});

test("history reconstructs retained recent text from the checkpoint keepID", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const current = yield* store.create(session());
    const old = user("msg_history_old", "old context that should be summarized");
    const retained = user("msg_history_retained", "latest request");
    const reply = assistant("msg_history_reply", "latest response");
    const checkpoint = Schema.decodeUnknownSync(SessionMessage.Info)({
      id: SessionMessage.ID.make("msg_history_compaction"),
      type: "compaction",
      status: "completed",
      reason: "auto",
      summary: "Summary of earlier work",
      metadata: { keepID: retained.id },
      time: { created: timestamp },
    });
    yield* store.appendMessage(current.id, old);
    yield* store.appendMessage(current.id, retained);
    yield* store.appendMessage(current.id, reply);
    yield* store.appendMessage(current.id, checkpoint);

    const history = SessionHistory.make(store);
    const loaded = yield* history.load(current.id);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]?.type, "compaction");
    assert.equal(
      loaded[0]?.metadata?.recent,
      "[User]: latest request\n\n[Assistant]: latest response",
    );
    assert.equal(loaded[0]?.metadata?.keepID, retained.id);
    yield* store.close();
  }));
  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});

test("history leaves legacy checkpoints without keepID unchanged", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const store = yield* SessionStore.Service;
    const current = yield* store.create(session());
    const checkpoint = Schema.decodeUnknownSync(SessionMessage.Info)({
      id: SessionMessage.ID.make("msg_history_legacy_compaction"),
      type: "compaction",
      status: "completed",
      reason: "manual",
      summary: "Legacy checkpoint",
      metadata: { recent: "previously stored text" },
      time: { created: timestamp },
    });
    yield* store.appendMessage(current.id, checkpoint);
    const loaded = yield* SessionHistory.make(store).load(current.id);
    assert.equal(loaded[0]?.metadata?.recent, "previously stored text");
    yield* store.close();
  }));
  await Effect.runPromise(Effect.provide(program, SessionStore.layer()));
});
