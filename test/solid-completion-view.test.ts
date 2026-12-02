import assert from "node:assert/strict";
import test from "node:test";
import { getVisibleCompletions } from "../src/tui/solid/controllers/completion-view.js";
import type { CompletionState } from "../src/tui/solid/controllers/completion.js";

const state = (index: number, count = 12): CompletionState => ({
  start: 0,
  end: 0,
  items: Array.from({ length: count }, (_, item) => `item-${item}`),
  index,
  kind: "command",
});

test("completion viewport is empty when there is no completion state", () => {
  assert.deepEqual(getVisibleCompletions(undefined), []);
});

test("completion viewport starts at the first item for an early selection", () => {
  assert.deepEqual(getVisibleCompletions(state(1)), [
    { item: "item-0", index: 0 },
    { item: "item-1", index: 1 },
    { item: "item-2", index: 2 },
    { item: "item-3", index: 3 },
    { item: "item-4", index: 4 },
  ]);
});

test("completion viewport follows the selected item while retaining source indexes", () => {
  assert.deepEqual(getVisibleCompletions(state(7)), [
    { item: "item-3", index: 3 },
    { item: "item-4", index: 4 },
    { item: "item-5", index: 5 },
    { item: "item-6", index: 6 },
    { item: "item-7", index: 7 },
  ]);
});

test("completion viewport clamps to the final page", () => {
  assert.deepEqual(getVisibleCompletions(state(11)), [
    { item: "item-7", index: 7 },
    { item: "item-8", index: 8 },
    { item: "item-9", index: 9 },
    { item: "item-10", index: 10 },
    { item: "item-11", index: 11 },
  ]);
});

test("completion viewport supports fewer entries than its limit", () => {
  assert.deepEqual(getVisibleCompletions(state(1, 2)), [
    { item: "item-0", index: 0 },
    { item: "item-1", index: 1 },
  ]);
});
