import assert from "node:assert/strict";
import test from "node:test";
import { createAgentEventQueue } from "../src/tui/controllers/agent-event-queue.js";
import type { AgentEvent } from "../src/core/agent/runtime.js";

const event = { type: "idle", sessionId: "session-1" } as AgentEvent;

test("agent event queue preserves insertion order", () => {
  const queue = createAgentEventQueue();
  const second = { type: "idle", sessionId: "session-2" } as AgentEvent;
  queue.push(event);
  queue.push(second);

  assert.equal(queue.size, 2);
  assert.deepEqual(queue.take(), [event, second]);
  assert.equal(queue.size, 0);
});

test("taking an empty agent event queue returns an empty array", () => {
  const queue = createAgentEventQueue();
  assert.deepEqual(queue.take(), []);
});

test("agent event queue clear discards pending events", () => {
  const queue = createAgentEventQueue();
  queue.push(event);
  queue.clear();

  assert.equal(queue.size, 0);
  assert.deepEqual(queue.take(), []);
});
