import assert from "node:assert/strict";
import type { SessionMessage } from "../src/core/session/model.js";
import test from "node:test";
import { nextFindMatchIndex, scrollOffsetForMessage, searchableMessageText, transcriptLineMatchesQuery, highlightSegments, messageHasToolOutputMatch } from "../src/tui/solid/controllers/session-find.js";

test("centers a found message in the transcript viewport", () => {
  const lines = Array.from({ length: 100 }, (_, index) => ({
    text: "line " + index,
    messageId: index >= 40 && index < 45 ? "target" : "message-" + index,
  }));
  const offset = scrollOffsetForMessage(lines, "target", 20);
  assert.equal(offset, 50);
});

test("clamps message navigation at the transcript boundaries", () => {
  const lines = Array.from({ length: 12 }, (_, index) => ({ text: "line " + index, messageId: index === 0 ? "first" : index === 11 ? "last" : "other" }));
  assert.equal(scrollOffsetForMessage(lines, "first", 6), 6);
  assert.equal(scrollOffsetForMessage(lines, "last", 6), 0);
});

test("returns undefined when a message is not present in the current transcript", () => {
  assert.equal(scrollOffsetForMessage([{ text: "line", messageId: "other" }], "missing", 10), undefined);
});

test("handles zero and negative viewport heights safely", () => {
  const lines = Array.from({ length: 4 }, (_, index) => ({ text: "line " + index, messageId: index === 2 ? "target" : "other" }));
  assert.equal(scrollOffsetForMessage(lines, "target", 0), 1);
  assert.equal(scrollOffsetForMessage(lines, "target", -5), 1);
});


test("message search indexes tool output and file content but never image bytes", () => {
  const message = {
    id: "searchable",
    sessionId: "session",
    role: "assistant",
    createdAt: 1,
    parts: [
      { type: "text", text: "Inspect the project" },
      { type: "tool", callId: "call-1", name: "read", title: "Read file", input: { filePath: "src/index.ts" }, status: "completed", output: "export const answer = 42" },
      { type: "file", path: "src/index.ts", content: "answer = 42" },
      { type: "image", mediaType: "image/png", data: "private-base64-image-bytes", path: "assets/screen.png" },
    ],
  } as SessionMessage;
  const searchable = searchableMessageText(message);
  assert.match(searchable, /Inspect the project/);
  assert.match(searchable, /src\/index\.ts/);
  assert.match(searchable, /export const answer = 42/);
  assert.match(searchable, /assets\/screen\.png/);
  assert.equal(searchable.includes("private-base64-image-bytes"), false);
});


test("transcript highlighting uses case-insensitive substring matching", () => {
  assert.equal(transcriptLineMatchesQuery("Update database schema", "DATABASE"), true);
  assert.equal(transcriptLineMatchesQuery("Update database schema", "missing"), false);
  assert.equal(transcriptLineMatchesQuery("anything", "  "), false);
});

test("cycles through search matches in both directions and wraps at each end", () => {
  assert.equal(nextFindMatchIndex(0, 3, -1), 2);
  assert.equal(nextFindMatchIndex(2, 3, 1), 0);
  assert.equal(nextFindMatchIndex(1, 3, 1), 2);
  assert.equal(nextFindMatchIndex(1, 3, -1), 0);
  assert.equal(nextFindMatchIndex(0, 0, 1), undefined);
});

test("inline highlighting splits original text and safely matches special characters", () => {
  assert.deepEqual(highlightSegments("Alpha DATABASE + beta", "database"), [
    { text: "Alpha ", matched: false },
    { text: "DATABASE", matched: true },
    { text: " + beta", matched: false },
  ]);
  assert.deepEqual(highlightSegments("a+b a-b", "a+b"), [
    { text: "a+b", matched: true },
    { text: " a-b", matched: false },
  ]);
  assert.deepEqual(highlightSegments("plain text", ""), [
    { text: "plain text", matched: false },
  ]);
});

test("search hits inside tool input and output request visible tool expansion", () => {
  const message = {
    id: "tool-message",
    sessionId: "session",
    role: "assistant",
    createdAt: 1,
    parts: [
      { type: "tool", callId: "call-1", name: "read", input: { filePath: "src/index.ts" }, status: "completed", output: "export const answer = 42" },
    ],
  } as SessionMessage;
  assert.equal(messageHasToolOutputMatch(message, "answer = 42"), true);
  assert.equal(messageHasToolOutputMatch(message, "src/index.ts"), true);
  assert.equal(messageHasToolOutputMatch(message, "not found"), false);
  assert.equal(messageHasToolOutputMatch(message, " "), false);
});
