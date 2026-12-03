import assert from "node:assert/strict";
import test from "node:test";
import type { SessionMessage } from "../packages/schema/src/session-message.js";
import {
  kept,
  messageToText,
  serializeToolContent,
  truncateToolOutput,
} from "../packages/core/src/session/recent-text.js";

const message = (value: Record<string, unknown>) => value as unknown as SessionMessage.Info;

test("recent transcript formatting keeps user and synthetic context but excludes system checkpoints", () => {
  assert.equal(messageToText(message({ type: "user", text: "inspect this", skills: [], files: [] })), "[User]: inspect this");
  assert.equal(messageToText(message({ type: "synthetic", text: "project rules" })), "[Synthetic context]: project rules");
  assert.equal(messageToText(message({ type: "system", text: "internal update" })), "");
  assert.equal(messageToText(message({ type: "compaction", status: "running" })), "");
});

test("assistant transcript formatting omits reasoning and preserves tool calls and results", () => {
  const assistant = message({
    type: "assistant",
    content: [
      { type: "reasoning", text: "private reasoning" },
      { type: "text", text: "I inspected the file." },
    ],
  });
  assert.equal(messageToText(assistant), "[Assistant]: I inspected the file.");
});

test("recent transcript truncates long tool output without splitting Unicode code points", () => {
  const output = truncateToolOutput("😀".repeat(1_251));
  assert.equal(Array.from(output.slice(0, output.indexOf("\n[truncated]"))).length, 1_250);
  assert.ok(output.endsWith("\n[truncated]"));
  assert.equal(truncateToolOutput("short"), "short");
});

test("tool content serialization labels non-text attachments", () => {
  const content = [
    { type: "text", text: "file contents" },
    { type: "image", mime: "image/png", name: "diagram.png" },
  ] as unknown as SessionMessage.ToolStateCompleted["content"];
  assert.equal(serializeToolContent(content), "file contents\n[Attached image/png: diagram.png]");
});

test("kept returns only the persisted recent section", () => {
  assert.equal(kept({ metadata: { recent: "recent transcript" } } as SessionMessage.CompactionCompleted), "recent transcript");
  assert.equal(kept({ metadata: {} } as SessionMessage.CompactionCompleted), "");
});
