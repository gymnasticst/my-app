import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import { MouseButton, type MouseEvent } from "@opentui/core";
import { createPaneResize } from "../src/tui/controllers/pane-resize.js";

test("pane resize commits the clamped pointer position on release", () => {
  createRoot((dispose) => {
    const committed: number[] = [];
    const resize = createPaneResize({
      value: () => 42,
      defaultValue: () => 42,
      clamp: (width) => Math.max(24, Math.min(72, width)),
      fromMouse: (event) => 120 - event.x - 1,
      contains: () => true,
      onCommit: (width) => committed.push(width),
    });
    const event = (x: number) => ({
      button: MouseButton.LEFT,
      x,
      preventDefault() {},
      stopPropagation() {},
    }) as unknown as MouseEvent;

    resize.onMouseDown(event(77));
    resize.onMouseDrag(event(20));
    assert.equal(resize.size(), 72);
    resize.onMouseUp(event(20));

    assert.equal(resize.resizing(), false);
    assert.equal(resize.size(), 72);
    assert.deepEqual(committed, [72]);
    dispose();
  });
});
