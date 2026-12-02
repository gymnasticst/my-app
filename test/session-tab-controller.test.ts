import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { SessionStore } from "../src/core/session/db.js";
import { createSessionController } from "../src/tui/controllers/session-controller.js";
import { createSessionTabController } from "../src/tui/solid/controllers/session-tabs.js";
import type { SessionContextValue } from "../src/tui/solid/context/session.js";
import type { RouteContextValue } from "../src/tui/solid/context/route.js";
import type { AgentContextValue } from "../src/tui/solid/context/agent.js";
import type { PermissionContextValue } from "../src/tui/solid/context/permission.js";

test("session tab controller switches, creates, closes and reopens project sessions", () => {
  const store = new SessionStore(":memory:");
  try {
    const first = store.createSession({ directory: "/project", title: "First" });
    const second = store.createSession({ directory: "/project", title: "Second" });
    store.saveSessionTabs("/project", { openIds: [first.id, second.id], closedIds: [] });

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
    const agent = { cancel: () => { cancellations++; } } as unknown as AgentContextValue;
    const permission = { denyAll: () => 0 } as unknown as PermissionContextValue;
    const [busy, setBusy] = createSignal(false);
    const [, setActivity] = createSignal("");
    const [, setQueuedPrompts] = createSignal<Array<{ prompt: string; images: string[] }>>([]);
    const [, setAttachments] = createSignal<string[]>([]);
    const [, setScrollOffset] = createSignal(0);
    const [, setMessages] = createSignal([...session.messages]);
    const [, setInput] = createSignal("");
    const [, setError] = createSignal<string>();
    const [agentName] = createSignal("build");
    const [model] = createSignal("openai/gpt-4o");

    let tabs!: ReturnType<typeof createSessionTabController>;
    const dispose = createRoot((dispose) => {
      tabs = createSessionTabController({
        store,
        directory: "/project",
        initialSessionId: first.id,
        session,
        route,
        agent,
        permission,
        busy,
        setBusy,
        setActivity,
        setQueuedPrompts,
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
      assert.deepEqual(tabs.openTabs().map((tab) => tab.title), ["First", "Second"]);

      tabs.switchSession(second.id);
      assert.equal(session.activeSession?.id, second.id);

      tabs.createNewSession();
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

      tabs.closeSessionTab(second.id);
      assert.equal(session.activeSession?.id, first.id);

      tabs.reopenSessionTab();
      assert.equal(session.activeSession?.id, second.id);
      assert.ok(tabs.openSessionIds().includes(second.id));
      assert.equal(cancellations, 0);
    } finally {
      dispose();
    }
  } finally {
    store.close();
  }
});
