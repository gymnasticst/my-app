import assert from "node:assert/strict";
import test from "node:test";
import { createDialogState, type DialogState } from "../src/tui/solid/context/dialog.js";

const dialog = (kind: DialogState["kind"], query = ""): DialogState => ({ kind, query, index: 0 });

test("Solid dialog provider opens, pushes and pops nested dialogs", () => {
  const state = createDialogState();
  state.open(dialog("settings"), [{ value: "general", label: "General" }]);
  state.push(dialog("keybindEdit"));
  assert.deepEqual(state.getSnapshot().stack.map((item) => item.kind), ["settings", "keybindEdit"]);
  state.pop();
  assert.equal(state.dialog?.kind, "settings");
  assert.equal(state.dialogItems[0]?.label, "General");
});

test("setDialog replaces the top entry and undefined clears the whole stack", () => {
  const state = createDialogState();
  state.open(dialog("settings"));
  state.push(dialog("keybindEdit"));
  state.setDialog((current) => current ? { ...current, query: "save" } : undefined);
  assert.equal(state.dialog?.query, "save");
  state.setDialog(undefined);
  assert.equal(state.stack.length, 0);
  assert.equal(state.dialog, undefined);
});

test("dialog item updates are isolated to the current stack entry", () => {
  const state = createDialogState();
  state.open(dialog("settings"), [{ value: "a", label: "A" }]);
  state.push(dialog("keybindEdit"), [{ value: "b", label: "B" }]);
  state.setDialogItems((items) => [...items, { value: "c", label: "C" }]);
  assert.deepEqual(state.dialogItems.map((item) => item.value), ["b", "c"]);
  state.pop();
  assert.deepEqual(state.dialogItems.map((item) => item.value), ["a"]);
});

test("Solid dialog snapshots remain stable after later stack changes", () => {
  const state = createDialogState();
  const before = state.getSnapshot();
  state.open(dialog("settings"));
  assert.deepEqual(before, { dialog: undefined, dialogItems: [], stack: [] });
  assert.equal(state.getSnapshot().dialog?.kind, "settings");
});

test("setDialog without an existing dialog creates a root dialog", () => {
  const state = createDialogState();
  state.setDialog(dialog("models"));
  assert.equal(state.dialog?.kind, "models");
  assert.equal(state.stack.length, 1);
});

test("dialog close callbacks run exactly when their stack entries leave", () => {
  const state = createDialogState();
  let rootClosed = 0;
  let childClosed = 0;
  state.open(dialog("settings"), [], () => { rootClosed += 1; });
  state.push(dialog("keybindEdit"), [], () => { childClosed += 1; });
  state.pop();
  assert.equal(childClosed, 1);
  assert.equal(rootClosed, 0);
  state.close();
  assert.equal(rootClosed, 1);
  assert.equal(childClosed, 1);
});
