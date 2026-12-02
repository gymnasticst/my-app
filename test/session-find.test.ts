import assert from "node:assert/strict";
import test from "node:test";
import { scrollOffsetForMessage } from "../src/tui/solid/controllers/session-find.js";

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
