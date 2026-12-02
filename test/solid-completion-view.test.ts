import assert from "node:assert/strict";
import test from "node:test";
import { getVisibleCompletions } from "../src/tui/solid/controllers/completion-view.js";
import type { CompletionState } from "../src/tui/solid/controllers/completion.js";

const state = (count: number, index: number): CompletionState => ({
  start: 0,
  end: 0,
  items: Array.from({ length: count }, (_, item) => `item-${item}`),
  index,
  kind: "command",
});

test("completion viewport preserves source indices around the selection", () => {
  assert.deepEqual(getVisibleCompletions(state(9, 4)), [
    { item: "item-0", index: 0 },
    { item: "item-1", index: 1 },
    { item: "item-2", index: 2 },
    { item: "item-3", index: 3 },
    { item: "item-4", index: 4 },
  ]);
  assert.deepEqual(getVisibleCompletions(state(9, 7)), [
    { item: "item-3", index: 3 },
    { item: "item-4", index: 4 },
    { item: "item-5", index: 5 },
    { item: "item-6", index: 6 },
    { item: "item-7", index: 7 },
  ]);
});

test("completion viewport clamps at the end and respects shorter lists", () => {
  assert.deepEqual(getVisibleCompletions(state(9, 8)).map((entry) => entry.index), [4, 5, 6, 7, 8]);
  assert.deepEqual(getVisibleCompletions(state(2, 1)), [
    { item: "item-0", index: 0 },
    { item: "item-1", index: 1 },
  ]);
  assert.deepEqual(getVisibleCompletions(undefined), []);
  assert.deepEqual(getVisibleCompletions(state(3, 1), 0), []);
});
