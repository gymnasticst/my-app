import assert from "node:assert/strict";
import test from "node:test";
import { createAgentEventHandler } from "../src/tui/controllers/agent-event-handler.js";
import type { AgentEvent } from "../src/core/agent/runtime.js";

function harness(activeSession = "session-1") {
  const calls: string[] = [];
  const handler = createAgentEventHandler({
    currentSessionId: () => activeSession,
    onSessionCreated: (event) => calls.push(`created:${event.sessionId}`),
    onSessionUpdated: (event) => calls.push(`updated:${event.sessionId}`),
    onTodoUpdated: () => calls.push("todo"),
    onError: (error) => calls.push(`error:${error}`),
    onIdle: () => calls.push("idle"),
    onTranscriptEvent: (event) => calls.push(`transcript:${event.type}`),
    onMessageCompleted: () => calls.push("completed"),
  });
  return { handler, calls };
}

test("agent event handler routes session lifecycle events", () => {
  const { handler, calls } = harness();
  handler({ type: "session.updated", sessionId: "session-1", session: {} } as AgentEvent);
  handler({ type: "todo.updated", sessionId: "session-1", todo: [] });
  handler({ type: "error", sessionId: "session-1", error: "failed" });
  handler({ type: "idle", sessionId: "session-1" });

  assert.deepEqual(calls, ["updated:session-1", "todo", "error:failed", "idle"]);
});

test("agent event handler ignores events for inactive sessions", () => {
  const { handler, calls } = harness();
  handler({ type: "session.updated", sessionId: "other", session: {} } as AgentEvent);
  handler({ type: "todo.updated", sessionId: "other", todo: [] });
  handler({ type: "error", sessionId: "other", error: "stale" });
  handler({ type: "idle", sessionId: "other" });

  assert.deepEqual(calls, []);
});

test("agent event handler forwards active transcript events and marks completion", () => {
  const { handler, calls } = harness();
  handler({ type: "text.delta", sessionId: "session-1", messageId: "m1", partIndex: 0, delta: "hi" });
  handler({ type: "message.completed", sessionId: "session-1", message: {} } as AgentEvent);

  assert.deepEqual(calls, ["transcript:text.delta", "transcript:message.completed", "completed"]);
});
