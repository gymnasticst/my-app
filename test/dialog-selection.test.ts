import assert from "node:assert/strict";
import test from "node:test";
import {
  createDialogSelectionHandler,
  type DialogSelectionDependencies,
} from "../src/tui/solid/controllers/dialog-selection.js";

test("dialog selection handler executes palette actions", () => {
  let closed = false;
  let openedSessions = false;
  const handler = createDialogSelectionHandler({
    services: {},
    dialogs: { close: () => { closed = true; } },
    openSessionsDialog: () => { openedSessions = true; },
  } as unknown as DialogSelectionDependencies);

  handler(
    { kind: "palette", query: "", index: 0 },
    { value: "sessions", label: "Sessions" },
  );

  assert.equal(closed, true);
  assert.equal(openedSessions, true);
});
