import assert from "node:assert/strict";
import test from "node:test";
import { filterDialogItems, visibleDialogItems } from "../src/tui/solid/ui/dialog-select.js";

const items = [
  { value: "openai/gpt-4.1", label: "GPT-4.1", hint: "OpenAI" },
  { value: "anthropic/claude-sonnet", label: "Claude Sonnet", hint: "Anthropic" },
  { value: "google/gemini", label: "Gemini", hint: "Google" },
];

test("shared dialog select filters case-insensitively across label, value and hint", () => {
  assert.deepEqual(filterDialogItems(items, "CLAUDE"), [items[1]]);
  assert.deepEqual(filterDialogItems(items, "openai/"), [items[0]]);
  assert.deepEqual(filterDialogItems(items, "google"), [items[2]]);
  assert.deepEqual(filterDialogItems(items, "  "), items);
  assert.deepEqual(filterDialogItems(items, "missing"), []);
});

test("shared dialog select keeps the selected row visible within its viewport", () => {
  assert.deepEqual(visibleDialogItems(items, 0, 2), [
    { item: items[0], index: 0 },
    { item: items[1], index: 1 },
  ]);
  assert.deepEqual(visibleDialogItems(items, 2, 2), [
    { item: items[1], index: 1 },
    { item: items[2], index: 2 },
  ]);
  assert.deepEqual(visibleDialogItems(items, 100, 2), [
    { item: items[1], index: 1 },
    { item: items[2], index: 2 },
  ]);
});
