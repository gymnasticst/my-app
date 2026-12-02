import assert from "node:assert/strict";
import test from "node:test";
import type { SessionStore } from "../src/core/session/db.js";
import type { Session, SessionMessage } from "../src/core/session/model.js";
import { createSessionController } from "../src/tui/controllers/session-controller.js";

function fixture() {
  const sessions: Session[] = [
    { id: "s-1", title: "First", directory: "/project", createdAt: 1, updatedAt: 1 },
    { id: "s-2", title: "Second", directory: "/project", createdAt: 2, updatedAt: 2 },
    { id: "other", title: "Other project", directory: "/elsewhere", createdAt: 3, updatedAt: 3 },
  ];
  const messages = new Map<string, SessionMessage[]>([
    ["s-1", [{ id: "m-1", sessionId: "s-1", role: "user", parts: [{ type: "text", text: "hello" }], createdAt: 1 }]],
  ]);
  let nextId = 0;
  const store = {
    listSessions: ({ directory }: { directory?: string } = {}) =>
      sessions.filter((session) => !directory || session.directory === directory),
    getSession: (id: string) => sessions.find((session) => session.id === id),
    listMessages: (id: string) => messages.get(id) ?? [],
    updateSession: (id: string, patch: Partial<Session>) => {
      const session = sessions.find((item) => item.id === id);
      if (!session) throw new Error("missing session");
      Object.assign(session, patch);
      return session;
    },
    deleteSession: (id: string) => {
      const index = sessions.findIndex((item) => item.id === id);
      if (index < 0) return false;
      sessions.splice(index, 1);
      messages.delete(id);
      return true;
    },
    createSession: (input: { directory: string; title?: string; agent?: string; model?: string }) => {
      const session: Session = {
        id: `created-${++nextId}`,
        title: input.title ?? "New session",
        directory: input.directory,
        agent: input.agent,
        model: input.model,
        createdAt: 10 + nextId,
        updatedAt: 10 + nextId,
      };
      sessions.unshift(session);
      return session;
    },
  } as unknown as SessionStore;
  return { store, sessions, messages };
}

test("session controller scopes the list to the project and loads initial messages", () => {
  const { store } = fixture();
  const controller = createSessionController(store, "/project", "s-1");
  assert.deepEqual(controller.getSnapshot().sessions.map((session) => session.id), ["s-1", "s-2"]);
  assert.equal(controller.getSnapshot().activeSession?.id, "s-1");
  assert.equal(controller.getSnapshot().messages[0]?.id, "m-1");
});

test("select switches the active session and rejects sessions from another directory", () => {
  const { store } = fixture();
  const controller = createSessionController(store, "/project", "s-1");
  assert.equal(controller.select("s-2"), true);
  assert.equal(controller.getSnapshot().activeSession?.id, "s-2");
  assert.equal(controller.select("other"), false);
  assert.equal(controller.getSnapshot().activeSession?.id, "s-2");
});

test("create makes the new session active and notifies subscribers", () => {
  const { store } = fixture();
  const controller = createSessionController(store, "/project");
  let notifications = 0;
  controller.subscribe(() => notifications++);
  const created = controller.create({ title: "Created from TUI", agent: "build" });
  assert.equal(controller.getSnapshot().activeSession?.id, created.id);
  assert.equal(controller.getSnapshot().sessions[0]?.id, created.id);
  assert.equal(created.title, "Created from TUI");
  assert.equal(notifications, 1);
});

test("refresh reloads sessions and active session messages", () => {
  const { store, messages } = fixture();
  const controller = createSessionController(store, "/project", "s-1");
  messages.set("s-1", [
    { id: "m-2", sessionId: "s-1", role: "assistant", parts: [{ type: "text", text: "done" }], createdAt: 2 },
  ]);
  controller.refresh();
  assert.equal(controller.getSnapshot().messages[0]?.id, "m-2");
});

test("rename updates a project session and rejects empty or foreign titles", () => {
  const { store } = fixture();
  const controller = createSessionController(store, "/project", "s-1");
  let notifications = 0;
  controller.subscribe(() => notifications++);

  assert.equal(controller.rename("s-1", "Renamed session"), true);
  assert.equal(controller.getSnapshot().activeSession?.title, "Renamed session");
  assert.equal(controller.rename("s-1", "   "), false);
  assert.equal(controller.rename("other", "Wrong project"), false);
  assert.equal(notifications, 1);
});

test("delete removes a project session and selects a replacement when active", () => {
  const { store } = fixture();
  const controller = createSessionController(store, "/project", "s-1");

  assert.equal(controller.delete("other"), false);
  assert.equal(controller.delete("s-1"), true);
  assert.equal(controller.getSnapshot().activeSession?.id, "s-2");
  assert.deepEqual(controller.getSnapshot().sessions.map((session) => session.id), ["s-2"]);
});


test("home starts without implicitly activating a persisted session", () => {
  const { store } = fixture();
  const controller = createSessionController(store, "/project");
  assert.equal(controller.getSnapshot().activeSession, undefined);
  assert.deepEqual(controller.getSnapshot().messages, []);
  assert.deepEqual(controller.getSnapshot().sessions.map((session) => session.id), ["s-1", "s-2"]);
});
