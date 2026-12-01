import assert from "node:assert/strict";
import test from "node:test";
import { applyAgentEvent } from "../src/tui/events.js";
import type { AgentEvent } from "../src/core/agent/runtime.js";
import type { SessionMessage } from "../src/core/session/model.js";

function message(parts: SessionMessage["parts"] = []): SessionMessage {
  return { id: "m1", sessionId: "s1", role: "assistant", parts, createdAt: 1 };
}

test("appends a started message once", () => {
  const first = message();
  const event: AgentEvent = { type: "message.started", sessionId: "s1", message: first };
  const once = applyAgentEvent([], event);
  assert.deepEqual(once, [first]);
  assert.equal(applyAgentEvent(once, event), once);
});

test("appends text and reasoning deltas immutably", () => {
  const original = message([{ type: "text", text: "Hello" }]);
  const next = applyAgentEvent([original], {
    type: "text.delta", sessionId: "s1", messageId: "m1", partIndex: 0, delta: " world",
  });
  assert.equal(next[0]?.parts[0]?.type === "text" ? next[0].parts[0].text : "", "Hello world");
  assert.equal(original.parts[0]?.type === "text" ? original.parts[0].text : "", "Hello");

  const reasoning = applyAgentEvent(next, {
    type: "reasoning.delta", sessionId: "s1", messageId: "m1", partIndex: 1, delta: "step",
  });
  assert.deepEqual(reasoning[0]?.parts[1], { type: "reasoning", text: "step" });
});

test("fills missing part positions and accumulates tool output", () => {
  const original = message();
  const first = applyAgentEvent([original], {
    type: "tool.output", sessionId: "s1", messageId: "m1", partIndex: 2, delta: "A",
  });
  assert.deepEqual(first[0]?.parts.slice(0, 2), [
    { type: "text", text: "" },
    { type: "text", text: "" },
  ]);
  assert.equal(first[0]?.parts[2]?.type === "tool" ? first[0].parts[2].output : "", "A");

  const second = applyAgentEvent(first, {
    type: "tool.output", sessionId: "s1", messageId: "m1", partIndex: 2, delta: "B",
  });
  assert.equal(second[0]?.parts[2]?.type === "tool" ? second[0].parts[2].output : "", "AB");
});

test("replaces a completed message and ignores events for unknown messages", () => {
  const original = message([{ type: "text", text: "partial" }]);
  const completed = { ...original, parts: [{ type: "text" as const, text: "complete" }], completedAt: 2 };
  const updated = applyAgentEvent([original], {
    type: "message.completed", sessionId: "s1", message: completed,
  });
  assert.deepEqual(updated[0], completed);
  const unchanged = [original];
  assert.equal(applyAgentEvent(unchanged, {
    type: "text.delta", sessionId: "s1", messageId: "missing", partIndex: 0, delta: "x",
  }), unchanged);
});
