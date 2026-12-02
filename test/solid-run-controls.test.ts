import assert from "node:assert/strict";
import test from "node:test";
import { createSignal } from "solid-js";
import type { SessionMessage } from "../src/core/session/model.js";
import type { AgentContextValue } from "../src/tui/solid/context/agent.js";
import type { PermissionContextValue } from "../src/tui/solid/context/permission.js";
import { createTuiRunControls } from "../src/tui/solid/controllers/run-controls.js";
import type { QueuedPrompt } from "../src/tui/solid/controllers/types.js";

function message(id: string): SessionMessage {
  return {
    id,
    sessionId: "session",
    role: "user",
    parts: [{ type: "text", text: id }],
    createdAt: 1,
  };
}

test("run cancellation resets activity, denies pending permissions and removes queued projections", () => {
  let cancelled = 0;
  let denied = 0;
  const [busy, setBusy] = createSignal(true);
  const [activity, setActivity] = createSignal("Generating");
  const [queuedPrompts, setQueuedPrompts] = createSignal<QueuedPrompt[]>([
    { id: "queued-1", prompt: "first", images: [] },
    { id: "queued-2", prompt: "second", images: [] },
  ]);
  const [messages, setMessages] = createSignal([
    message("history"),
    message("queued-1"),
    message("queued-2"),
  ]);

  const controls = createTuiRunControls({
    agent: { cancel: () => { cancelled++; } } as unknown as AgentContextValue,
    permission: { denyAll: () => { denied++; return 1; } } as unknown as PermissionContextValue,
    queuedPrompts,
    setQueuedPrompts,
    setMessages,
    setBusy,
    setActivity,
  });

  controls.cancelRun();

  assert.equal(cancelled, 1);
  assert.equal(denied, 1);
  assert.equal(busy(), false);
  assert.equal(activity(), "");
  assert.deepEqual(queuedPrompts(), []);
  assert.deepEqual(messages().map((item) => item.id), ["history"]);
});

test("clearing an empty prompt queue preserves the transcript", () => {
  const [queuedPrompts, setQueuedPrompts] = createSignal<QueuedPrompt[]>([]);
  const [messages, setMessages] = createSignal([message("history")]);
  const controls = createTuiRunControls({
    agent: { cancel() {} } as unknown as AgentContextValue,
    permission: { denyAll: () => 0 } as unknown as PermissionContextValue,
    queuedPrompts,
    setQueuedPrompts,
    setMessages,
    setBusy() {},
    setActivity() {},
  });

  controls.clearQueuedPrompts();

  assert.deepEqual(messages().map((item) => item.id), ["history"]);
});
