import assert from "node:assert/strict";
import test from "node:test";
import { copySelection, handleSelectionKey, type SelectionRenderer } from "../src/tui/selection.js";

function selectionRenderer(text: string): SelectionRenderer & { cleared: number } {
  let cleared = 0;
  return {
    cleared,
    getSelection: () => ({
      getSelectedText: () => text,
      selectedRenderables: [],
      isStart: false,
      behavior: "character",
    }),
    clearSelection() {
      cleared += 1;
      this.cleared = cleared;
    },
  };
}

test("selection copy writes selected transcript text and reports success", async () => {
  const renderer = selectionRenderer("selected answer");
  let copied = "";
  let success = 0;
  const accepted = copySelection(renderer, {
    write: async (text) => { copied = text; },
  }, {
    copied: () => { success += 1; },
    failed: (error) => { throw error; },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(accepted, true);
  assert.equal(copied, "selected answer");
  assert.equal(success, 1);
});

test("Ctrl+C copies an active terminal selection and consumes the key", async () => {
  const renderer = selectionRenderer("tool output");
  let prevented = 0;
  let stopped = 0;
  let copied = "";
  const handled = handleSelectionKey(renderer, {
    ctrl: true,
    name: "c",
    preventDefault: () => { prevented += 1; },
    stopPropagation: () => { stopped += 1; },
  }, {
    write: async (text) => { copied = text; },
  }, {
    copied: () => undefined,
    failed: (error) => { throw error; },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handled, true);
  assert.equal(copied, "tool output");
  assert.equal(prevented, 1);
  assert.equal(stopped, 1);
});

test("Escape clears a selection before reaching application shortcuts", () => {
  const renderer = selectionRenderer("selected text");
  let prevented = 0;
  let stopped = 0;
  const handled = handleSelectionKey(renderer, {
    name: "escape",
    preventDefault: () => { prevented += 1; },
    stopPropagation: () => { stopped += 1; },
  }, { write: async () => undefined }, {
    copied: () => undefined,
    failed: () => undefined,
  });
  assert.equal(handled, true);
  assert.equal(renderer.cleared, 1);
  assert.equal(prevented, 1);
  assert.equal(stopped, 1);
});
