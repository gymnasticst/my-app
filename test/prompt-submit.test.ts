import assert from "node:assert/strict";
import test from "node:test";
import { createSignal } from "solid-js";
import { SessionStore } from "../src/core/session/db.js";
import { createSessionController } from "../src/tui/controllers/session-controller.js";
import { createPromptSubmitHandler, type QueuedPrompt } from "../src/tui/solid/controllers/prompt-submit.js";
import type { SessionContextValue } from "../src/tui/solid/context/session.js";
import type { RouteContextValue } from "../src/tui/solid/context/route.js";
import type { AgentContextValue } from "../src/tui/solid/context/agent.js";
import type { SessionMessage } from "../src/core/session/model.js";
import type { CompletionState } from "../src/tui/solid/controllers/completion.js";
import type { PromptHistoryEntry } from "../src/tui/controllers/prompt-history.js";

test("prompt submit creates a session, sends attachments and drains state", async () => {
  const store = new SessionStore(":memory:");
  try {
    const sessionStore = createSessionController(store, "/project");
    const session: SessionContextValue = {
      get sessions() { return sessionStore.getSnapshot().sessions; },
      get activeSession() { return sessionStore.getSnapshot().activeSession; },
      get messages() { return sessionStore.getSnapshot().messages; },
      refresh: sessionStore.refresh,
      select: sessionStore.select,
      create: sessionStore.create,
      rename: sessionStore.rename,
      delete: sessionStore.delete,
    };
    let routeData: { type: "home" } | { type: "session"; sessionId: string } = { type: "home" };
    const route: RouteContextValue = {
      get data() { return routeData; },
      navigate(next) {
        routeData = next;
        if (next.type === "session") sessionStore.select(next.sessionId);
      },
    };
    const [input, setInput] = createSignal("Implement the feature");
    const [completion, setCompletion] = createSignal<CompletionState>();
    const [busy, setBusy] = createSignal(false);
    const [attachments, setAttachments] = createSignal(["draft.png"]);
    const [queuedPrompts, setQueuedPrompts] = createSignal<QueuedPrompt[]>([]);
    const [notice, setNotice] = createSignal<string>();
    const [error, setError] = createSignal<string>();
    const [openSessionIds, setOpenSessionIds] = createSignal<string[]>([]);
    const [scrollOffset, setScrollOffset] = createSignal(4);
    const [activity, setActivity] = createSignal("");
    const [messages, setMessages] = createSignal<SessionMessage[]>([]);
    const [model] = createSignal("openai/gpt-4o");
    const [agentName] = createSignal("build");
    let captured: Record<string, unknown> | undefined;
    const history: PromptHistoryEntry[] = [];
    const agent = {
      run: async (request: Record<string, unknown>, callbacks: { onSuccess(result: { error?: string }): void; onFinally(): void }) => {
        captured = request;
        callbacks.onSuccess({});
        callbacks.onFinally();
      },
    } as unknown as AgentContextValue;
    const providerCore = { hasModel: async () => true } as unknown as import("../src/core/providers/provider-core-runtime.js").ProviderCoreRuntime;
    const submit = createPromptSubmitHandler({
      setInput,
      setCompletion,
      promptHistory: { add: (value) => history.push(value), reset: () => history.length = 0 },
      runSlashCommand: () => undefined,
      busy,
      attachments,
      setAttachments,
      queuedPrompts,
      setQueuedPrompts,
      setNotice,
      model,
      setError,
      providerCore,
      session,
      route,
      openSessionIds,
      setOpenSessionIds,
      agentName,
      setScrollOffset,
      completionController: { invalidate: () => undefined },
      setBusy,
      setActivity,
      agent,
      setMessages,
    });

    await submit("Implement the feature");
    assert.equal(captured?.prompt, "Implement the feature");
    assert.deepEqual(captured?.images, ["draft.png"]);
    assert.equal(routeData.type, "session");
    if (routeData.type !== "session") throw new Error("Expected the new session route");
    assert.equal(captured?.sessionId, routeData.sessionId);
    assert.deepEqual(openSessionIds(), [routeData.sessionId]);
    assert.equal(input(), "");
    assert.deepEqual(attachments(), []);
    assert.equal(scrollOffset(), 0);
    assert.equal(busy(), false);
    assert.equal(activity(), "");
    assert.deepEqual(history.map((item) => item.text), ["Implement the feature"]);
    assert.equal(history[0]?.files[0]?.uri, "draft.png");
    assert.equal(error(), undefined);
    assert.equal(notice(), undefined);
    assert.deepEqual(messages(), []);
  } finally {
    store.close();
  }
});


test("busy prompt is shown as queued with a stable message ID", async () => {
  const [busy] = createSignal(true);
  const [queuedPrompts, setQueuedPrompts] = createSignal<QueuedPrompt[]>([]);
  const [messages, setMessages] = createSignal<SessionMessage[]>([]);
  const [input, setInput] = createSignal("follow-up task");
  const active = { id: "session-queued", title: "Active", directory: "/project", createdAt: 1, updatedAt: 1 };
  const submit = createPromptSubmitHandler({
    setInput, setCompletion: () => undefined,
    promptHistory: { add: () => undefined, reset: () => undefined },
    runSlashCommand: () => undefined, busy,
    attachments: () => [], setAttachments: () => undefined,
    queuedPrompts, setQueuedPrompts, setNotice: () => undefined,
    model: () => "openai/gpt-4o", setError: () => undefined,
    providerCore: { hasModel: async () => true } as unknown as import("../src/core/providers/provider-core-runtime.js").ProviderCoreRuntime,
    session: { activeSession: active } as unknown as SessionContextValue,
    route: { data: { type: "session", sessionId: active.id }, navigate: () => undefined } as unknown as RouteContextValue,
    openSessionIds: () => [active.id], setOpenSessionIds: () => undefined,
    agentName: () => "build", setScrollOffset: () => undefined,
    completionController: { invalidate: () => undefined }, setBusy: () => undefined,
    setActivity: () => undefined, agent: {} as AgentContextValue, setMessages,
  });
  await submit("follow-up task");
  assert.equal(queuedPrompts().length, 1);
  assert.equal(queuedPrompts()[0]?.prompt, "follow-up task");
  assert.equal(messages()[0]?.deliveryStatus, "queued");
  assert.equal(messages()[0]?.id, queuedPrompts()[0]?.id);
  assert.equal(input(), "");
});

test("dispatched prompt is shown as sent and passes its message ID to the runtime", async () => {
  const [busy] = createSignal(false);
  const [messages, setMessages] = createSignal<SessionMessage[]>([]);
  const active = { id: "session-sent", title: "Active", directory: "/project", createdAt: 1, updatedAt: 1 };
  let request: Record<string, unknown> | undefined;
  const submit = createPromptSubmitHandler({
    setInput: () => undefined, setCompletion: () => undefined,
    promptHistory: { add: () => undefined, reset: () => undefined },
    runSlashCommand: () => undefined, busy,
    attachments: () => [], setAttachments: () => undefined,
    queuedPrompts: () => [], setQueuedPrompts: () => undefined, setNotice: () => undefined,
    model: () => "openai/gpt-4o", setError: () => undefined,
    providerCore: { hasModel: async () => true } as unknown as import("../src/core/providers/provider-core-runtime.js").ProviderCoreRuntime,
    session: { activeSession: active } as unknown as SessionContextValue,
    route: { data: { type: "session", sessionId: active.id }, navigate: () => undefined } as unknown as RouteContextValue,
    openSessionIds: () => [active.id], setOpenSessionIds: () => undefined,
    agentName: () => "build", setScrollOffset: () => undefined,
    completionController: { invalidate: () => undefined }, setBusy: () => undefined,
    setActivity: () => undefined,
    agent: { run: async (input: Record<string, unknown>) => { request = input; } } as unknown as AgentContextValue,
    setMessages,
  });
  await submit("send this now");
  assert.equal(messages()[0]?.deliveryStatus, "sent");
  assert.equal(request?.messageId, messages()[0]?.id);
});
