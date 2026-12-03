import assert from "node:assert/strict";
import test from "node:test";
import { expandPastedTextPlaceholders, summarizePastedText } from "../src/tui/prompt/paste.js";

test("large and multiline paste uses OpenCode-style summaries", () => {
  assert.equal(summarizePastedText("short text"), undefined);
  assert.equal(summarizePastedText("one\ntwo"), undefined);
  assert.equal(summarizePastedText("one\ntwo\nthree"), "[Pasted ~3 lines]");
  assert.equal(summarizePastedText("x".repeat(151)), "[Pasted ~1 lines]");
});

test("paste expansion restores full content in insertion order", () => {
  const prompt = "before [Pasted ~3 lines] middle [Pasted ~3 lines] after";
  const expanded = expandPastedTextPlaceholders(prompt, [
    { placeholder: "[Pasted ~3 lines]", text: "first\nsecond\nthird" },
    { placeholder: "[Pasted ~3 lines]", text: "alpha\nbeta\ngamma" },
  ]);
  assert.equal(expanded, "before first\nsecond\nthird middle alpha\nbeta\ngamma after");
});

test("paste expansion ignores placeholders removed by later edits", () => {
  assert.equal(
    expandPastedTextPlaceholders("keep this", [{ placeholder: "[Pasted ~3 lines]", text: "discard me" }]),
    "keep this",
  );
});
