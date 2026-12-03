import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import type { SessionMessage } from "../src/core/session/model.js";
import { SessionStore } from "../src/core/session/db.js";
import { createSessionController } from "../src/tui/controllers/session-controller.js";
import { createSessionTabController } from "../src/tui/solid/controllers/session-tabs.js";
import type { SessionContextValue } from "../src/tui/solid/context/session.js";
import type { RouteContextValue } from "../src/tui/solid/context/route.js";
import type { QueuedPrompt } from "../src/tui/solid/controllers/types.js";

test("session tab controller switches, creates, closes and reopens project sessions", () => {
  const store = new SessionStore(":memory:");
  try {
    const first = store.createSession({ directory: "/project", title: "First" });
    const second = store.createSession({ directory: "/project", title: "Second" });
    store.saveSessionTabs("/project", { openIds: [first.id, second.id, "deleted-session"], closedIds: ["deleted-session"] });

    const sessions = createSessionController(store, "/project", first.id);
    const session: SessionContextValue = {
      get sessions() { return sessions.getSnapshot().sessions; },
      get activeSession() { return sessions.getSnapshot().activeSession; },
      get messages() { return sessions.getSnapshot().messages; },
      refresh: sessions.refresh,
      select: sessions.select,
      create: sessions.create,
      rename: sessions.rename,
      delete: sessions.delete,
    };
    let routeData: { type: "home" } | { type: "session"; sessionId: string } = { type: "session", sessionId: first.id };
    const route: RouteContextValue = {
      get data() { return routeData; },
      navigate(next) {
        routeData = next;
        if (next.type === "session") sessions.select(next.sessionId);
      },
    };
    let cancellations = 0;
    let queueClears = 0;
    const [busy, setBusy] = createSignal(false);
    const [queuedPrompts, setQueuedPrompts] = createSignal<QueuedPrompt[]>([
      { id: "queued-1", prompt: "queued prompt", images: [] },
    ]);
    const historyMessage = { id: "history" } as SessionMessage;
    const queuedMessage = { id: "queued-1" } as SessionMessage;
    const [messages, setMessages] = createSignal<SessionMessage[]>([historyMessage, queuedMessage]);
    const [, setAttachments] = createSignal<string[]>([]);
    const [, setScrollOffset] = createSignal(0);
    const [, setInput] = createSignal("");
    const [, setError] = createSignal<string>();
    const [agentName] = createSignal("build");
    const [model] = createSignal("openai/gpt-4o");

    const clearQueuedPrompts = () => {
      queueClears++;
      const ids = new Set(queuedPrompts().map((item) => item.id));
      setQueuedPrompts([]);
      if (ids.size) setMessages((current) => current.filter((message) => !ids.has(message.id)));
    };

    let tabs!: ReturnType<typeof createSessionTabController>;
    const dispose = createRoot((dispose) => {
      tabs = createSessionTabController({
        store,
        directory: "/project",
        initialSessionId: first.id,
        session,
        route,
        busy,
        cancelRun: () => {
          cancellations++;
          setBusy(false);
          clearQueuedPrompts();
        },
        clearQueuedPrompts,
        setAttachments,
        setScrollOffset,
        setMessages,
        setInput,
        setError,
        agentName,
        model,
      });
      return dispose;
    });

    try {
      assert.deepEqual(tabs.openSessionIds(), [first.id, second.id]);
      assert.deepEqual(tabs.closedSessionIds(), []);
      assert.deepEqual(tabs.openTabs().map((tab) => tab.title), ["First", "Second"]);
      tabs.switchSession("deleted-session");
      assert.equal(session.activeSession?.id, first.id);
      assert.deepEqual(tabs.openSessionIds(), [first.id, second.id]);
      tabs.moveSessionTab(second.id, 0);
      assert.deepEqual(tabs.openSessionIds(), [second.id, first.id]);
      tabs.moveSessionTab(second.id, 1);
      assert.deepEqual(tabs.openSessionIds(), [first.id, second.id]);

      tabs.switchSession(second.id);
      assert.equal(session.activeSession?.id, second.id);
      assert.equal(queueClears, 1);
      assert.deepEqual(queuedPrompts(), []);
      assert.deepEqual(messages().map((message) => message.id), ["history"]);
      tabs.navigateHistory(-1);
      assert.equal(session.activeSession?.id, first.id);
      tabs.navigateHistory(1);
      assert.equal(session.activeSession?.id, second.id);

      setBusy(true);
      setQueuedPrompts([{ id: "queued-2", prompt: "queued during run", images: [] }]);
      setMessages((current) => [...current, { id: "queued-2" } as SessionMessage]);
      tabs.createNewSession();
      assert.equal(cancellations, 1);
      assert.deepEqual(queuedPrompts(), []);
      const created = session.activeSession;
      assert.ok(created);
      assert.equal(routeData.type, "session");
      if (routeData.type !== "session") throw new Error("Expected a session route");
      assert.equal(routeData.sessionId, created.id);
      assert.equal(session.activeSession?.id, created.id);
      assert.deepEqual(tabs.openSessionIds(), [first.id, second.id, created.id]);

      tabs.closeSessionTab(created.id);
      assert.equal(session.activeSession?.id, second.id);
      assert.ok(tabs.closedSessionIds().includes(created.id));
      assert.equal(session.delete(created.id), true);
      tabs.reopenSessionTab();
      assert.equal(session.activeSession?.id, second.id);
      assert.ok(!tabs.openSessionIds().includes(created.id));

      tabs.closeSessionTab(second.id);
      assert.equal(session.activeSession?.id, first.id);

      tabs.reopenSessionTab();
      assert.equal(session.activeSession?.id, second.id);
      assert.ok(tabs.openSessionIds().includes(second.id));
      assert.equal(cancellations, 1);
    } finally {
      dispose();
    }
  } finally {
    store.close();
  }
});
