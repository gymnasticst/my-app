import assert from "node:assert/strict";
import test from "node:test";
import * as LiveToolMetadata from "../packages/core/src/session/runner/live-tool-metadata.js";
import type { SessionMessage } from "../packages/schema/src/session-message.js";

const assistant = (id: string, content: SessionMessage.AssistantContent[]) => ({
  id,
  type: "assistant",
  content,
}) as SessionMessage.Info;

const runningTool = (id: string, metadata: Record<string, unknown> = {}) => ({
  type: "tool",
  id,
  name: "bash",
  state: { status: "running", input: {}, metadata },
  time: { created: 1 },
}) as SessionMessage.AssistantContent;

test("live tool metadata overlays only the matching running call and preserves existing fields", () => {
  const messageID = "msg_live_overlay";
  const original = assistant(messageID, [
    runningTool("call_a", { command: "npm test" }),
    runningTool("call_b"),
    {
      type: "tool",
      id: "call_done",
      name: "read",
      state: { status: "completed", input: {}, content: [{ type: "text", text: "ok" }] },
      time: { created: 1, completed: 2 },
    } as unknown as SessionMessage.AssistantContent,
  ]);

  LiveToolMetadata.set(messageID, "call_a", { title: "Running tests", progress: 40 } as never);
  const result = LiveToolMetadata.overlay(original) as Extract<SessionMessage.Info, { type: "assistant" }>;

  assert.notEqual(result, original);
  assert.deepEqual(result.content[0], {
    ...original.content[0],
    state: {
      ...original.content[0]!.state,
      metadata: { command: "npm test", title: "Running tests", progress: 40 },
    },
  });
  assert.equal(result.content[1], original.content[1]);
  assert.equal(result.content[2], original.content[2]);
  LiveToolMetadata.clear(messageID);
});

test("live tool metadata can clear one call without removing other progress", () => {
  const messageID = "msg_live_clear";
  LiveToolMetadata.set(messageID, "call_a", { title: "A" } as never);
  LiveToolMetadata.set(messageID, "call_b", { title: "B" } as never);
  LiveToolMetadata.clear(messageID, "call_a");

  const result = LiveToolMetadata.overlay(assistant(messageID, [
    runningTool("call_a"),
    runningTool("call_b"),
  ])) as Extract<SessionMessage.Info, { type: "assistant" }>;

  assert.deepEqual(result.content[0]!.state, { status: "running", input: {}, metadata: {} });
  assert.deepEqual(result.content[1]!.state, { status: "running", input: {}, metadata: { title: "B" } });
  LiveToolMetadata.clear(messageID);
});

test("live tool metadata leaves non-assistant messages unchanged", () => {
  const message = { id: "msg_user", type: "user", text: "hello" } as unknown as SessionMessage.Info;
  assert.equal(LiveToolMetadata.overlay(message), message);
});
