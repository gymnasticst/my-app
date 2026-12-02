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


test("model selection persists the default and active session, then closes the picker", () => {
  let closed = false;
  let selected: string | undefined;
  let persisted: string | undefined;
  let updated: { id: string; patch: { model: string } } | undefined;
  let error: string | undefined;
  const handler = createDialogSelectionHandler({
    services: {
      providers: { splitModelRef: (value: string) => ({ provider: "openrouter", model: value }) },
      store: { updateSession: (id: string, patch: { model: string }) => { updated = { id, patch }; } },
    },
    dialogs: { close: () => { closed = true; } },
    session: { activeSession: { id: "session-1" } },
    setModel: (value: string) => { selected = value; },
    persistModel: (value: string) => { persisted = value; },
    setError: (value: string | undefined) => { error = value; },
  } as unknown as DialogSelectionDependencies);
  handler({ kind: "models", query: "", index: 0 }, { value: "openrouter/openai/gpt-4o-mini", label: "GPT-4o mini" });
  assert.equal(selected, "openrouter/openai/gpt-4o-mini");
  assert.equal(persisted, selected);
  assert.deepEqual(updated, { id: "session-1", patch: { model: selected } });
  assert.equal(closed, true);
  assert.equal(error, undefined);
});

test("model picker remains open when model persistence fails", () => {
  let closed = false;
  let selected: string | undefined;
  let error: string | undefined;
  const handler = createDialogSelectionHandler({
    services: { providers: { splitModelRef: () => ({ provider: "openai", model: "gpt-4o" }) } },
    dialogs: { close: () => { closed = true; } },
    persistModel: () => { throw new Error("read-only config"); },
    setModel: (value: string) => { selected = value; },
    setError: (value: string | undefined) => { error = value; },
  } as unknown as DialogSelectionDependencies);
  handler({ kind: "models", query: "", index: 0 }, { value: "openai/gpt-4o", label: "GPT-4o" });
  assert.equal(closed, false);
  assert.equal(selected, undefined);
  assert.equal(error, "read-only config");
});
