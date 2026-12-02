import assert from "node:assert/strict";
import test from "node:test";
import { SessionStore } from "../src/core/session/db.js";
import { forkSessionAtMessage } from "../src/tui/solid/controllers/session-fork.js";

test("fork creates a child session with an isolated transcript prefix", () => {
  const store = new SessionStore(":memory:");
  try {
    const source = store.createSession({ directory: "/project", title: "Implement feature", agent: "build", model: "openai/gpt-4o" });
    store.updateSession(source.id, { summary: "Working on a feature", todo: [{ content: "Implement it", status: "in_progress" }] });
    const updatedSource = store.requireSession(source.id);
    const first = store.appendMessage({
      id: "message-1", sessionId: source.id, role: "user",
      parts: [{ type: "text", text: "Build the feature" }], createdAt: 1,
    });
    const second = store.appendMessage({
      id: "message-2", sessionId: source.id, role: "assistant",
      parts: [{ type: "text", text: "Initial implementation" }], createdAt: 2,
    });
    store.appendMessage({
      id: "message-3", sessionId: source.id, role: "user",
      parts: [{ type: "text", text: "Add another requirement" }], createdAt: 3,
    });

    const result = forkSessionAtMessage(store, source.id, second.id);
    const copied = store.listMessages(result.session.id);
    assert.equal(result.session.parentId, source.id);
    assert.equal(result.session.directory, source.directory);
    assert.equal(result.session.agent, source.agent);
    assert.equal(result.session.model, source.model);
    assert.equal(result.session.summary, updatedSource.summary);
    assert.deepEqual(result.session.todo, updatedSource.todo);
    assert.equal(result.copiedMessages, 2);
    assert.equal(copied.length, 2);
    assert.deepEqual(copied.map((message) => message.parts), [first.parts, second.parts]);
    assert.ok(copied.every((message) => message.sessionId === result.session.id));
    assert.ok(copied.every((message) => ![first.id, second.id].includes(message.id)));
    assert.equal(store.listMessages(source.id).length, 3);
  } finally {
    store.close();
  }
});

test("fork rejects a message outside the source session without creating a child", () => {
  const store = new SessionStore(":memory:");
  try {
    const source = store.createSession({ directory: "/project", title: "Source" });
    assert.throws(() => forkSessionAtMessage(store, source.id, "missing-message"), /not part of this session/);
    assert.equal(store.listSessions({ directory: "/project" }).length, 1);
  } finally {
    store.close();
  }
});

test("fork rolls back its new session when copying fails", () => {
  const store = new SessionStore(":memory:");
  try {
    const source = store.createSession({ directory: "/project", title: "Source" });
    const message = store.appendMessage({
      id: "message-1", sessionId: source.id, role: "user",
      parts: [{ type: "text", text: "hello" }], createdAt: 1,
    });
    const brokenStore = new Proxy(store, {
      get(target, property) {
        if (property === "appendMessage") return () => { throw new Error("copy failed"); };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as SessionStore;
    assert.throws(() => forkSessionAtMessage(brokenStore, source.id, message.id), /copy failed/);
    assert.equal(store.listSessions({ directory: "/project" }).length, 1);
  } finally {
    store.close();
  }
});
