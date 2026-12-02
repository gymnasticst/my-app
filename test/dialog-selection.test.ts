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


test("settings selection applies the value and keeps the refreshed settings dialog open", () => {
  let closed = false;
  let applied: string | undefined;
  let reopened = false;
  const handler = createDialogSelectionHandler({
    services: {},
    dialogs: { close: () => { closed = true; } },
    applySetting: (id) => { applied = id; },
    openSettingsDialog: () => { reopened = true; },
  } as unknown as DialogSelectionDependencies);

  handler(
    { kind: "settings", query: "", index: 0 },
    { value: "session.sidebar", label: "Session sidebar" },
  );

  assert.equal(applied, "session.sidebar");
  assert.equal(reopened, true);
  assert.equal(closed, false);
});
