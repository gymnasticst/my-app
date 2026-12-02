import assert from "node:assert/strict";
import test from "node:test";
import { createDialogStore, type DialogState } from "../src/tui/controllers/dialog-store.js";

const dialog = (kind: DialogState["kind"], query = ""): DialogState => ({ kind, query, index: 0 });

test("dialog store opens, pushes and pops nested dialogs", () => {
  const store = createDialogStore();
  store.open(dialog("settings"), [{ value: "general", label: "General" }]);
  store.push(dialog("keybindEdit"));
  assert.deepEqual(store.getSnapshot().stack.map((item) => item.kind), ["settings", "keybindEdit"]);
  store.pop();
  assert.equal(store.dialog?.kind, "settings");
  assert.equal(store.dialogItems[0]?.label, "General");
});

test("setDialog replaces the top entry and undefined clears the whole stack", () => {
  const store = createDialogStore();
  store.open(dialog("settings"));
  store.push(dialog("keybindEdit"));
  store.setDialog((current) => current ? { ...current, query: "save" } : undefined);
  assert.equal(store.dialog?.query, "save");
  store.setDialog(undefined);
  assert.equal(store.stack.length, 0);
  assert.equal(store.dialog, undefined);
});

test("dialog item updates are isolated to the current stack entry", () => {
  const store = createDialogStore();
  store.open(dialog("settings"), [{ value: "a", label: "A" }]);
  store.push(dialog("keybindEdit"), [{ value: "b", label: "B" }]);
  store.setDialogItems((items) => [...items, { value: "c", label: "C" }]);
  assert.deepEqual(store.dialogItems.map((item) => item.value), ["b", "c"]);
  store.pop();
  assert.deepEqual(store.dialogItems.map((item) => item.value), ["a"]);
});

test("subscribers receive immutable snapshots on state changes", () => {
  const store = createDialogStore();
  const snapshots: string[] = [];
  const unsubscribe = store.subscribe(() => snapshots.push(store.getSnapshot().dialog?.kind ?? "closed"));
  store.open(dialog("settings"));
  store.close();
  unsubscribe();
  store.open(dialog("help"));
  assert.deepEqual(snapshots, ["settings", "closed"]);
});

test("setDialog without an existing dialog creates a root dialog", () => {
  const store = createDialogStore();
  store.setDialog(dialog("models"));
  assert.equal(store.dialog?.kind, "models");
  assert.equal(store.stack.length, 1);
});
