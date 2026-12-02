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


test("model selection delegates to the provider model controller and closes the picker", () => {
  let closed = false;
  let selected: string | undefined;
  const handler = createDialogSelectionHandler({
    services: {},
    dialogs: { close: () => { closed = true; } },
    selectModel: (value: string) => { selected = value; return true; },
  } as unknown as DialogSelectionDependencies);
  handler({ kind: "models", query: "", index: 0 }, { value: "openrouter/openai/gpt-4o-mini", label: "GPT-4o mini" });
  assert.equal(selected, "openrouter/openai/gpt-4o-mini");
  assert.equal(closed, true);
});

test("model picker remains open when the provider model controller rejects selection", () => {
  let closed = false;
  let selected: string | undefined;
  const handler = createDialogSelectionHandler({
    services: {},
    dialogs: { close: () => { closed = true; } },
    selectModel: (value: string) => { selected = value; return false; },
  } as unknown as DialogSelectionDependencies);
  handler({ kind: "models", query: "", index: 0 }, { value: "openai/gpt-4o", label: "GPT-4o" });
  assert.equal(closed, false);
  assert.equal(selected, "openai/gpt-4o");
});

test("deleting the active session delegates cancellation and clears queued projections", () => {
  let cancelled = 0;
  let cleared = 0;
  let attachmentsCleared = false;
  let deleted = false;
  const active = { id: "active" };
  const handler = createDialogSelectionHandler({
    services: {},
    dialogs: { close() {} },
    session: {
      activeSession: active,
      delete: (id: string) => { deleted = id === "active"; return true; },
      get messages() { return []; },
    },
    route: { navigate() {} },
    busy: () => true,
    pendingDeleteSessionId: () => "active",
    clearQueuedPrompts: () => { cleared++; },
    cancelRun: () => { cancelled++; },
    setAttachments: (value: string[]) => { attachmentsCleared = value.length === 0; },
    setOpenSessionIds: () => {},
    setClosedSessionIds: () => {},
    setMessages: () => {},
    setNotice: () => {},
    setError: () => {},
    setPendingDeleteSessionId: () => {},
  } as unknown as DialogSelectionDependencies);

  handler(
    { kind: "sessionDeleteConfirm", query: "", index: 0 },
    { value: "confirm", label: "Delete session" },
  );

  assert.equal(cancelled, 1);
  assert.equal(cleared, 0);
  assert.equal(attachmentsCleared, true);
  assert.equal(deleted, true);
});

test("session find selection navigates to the selected transcript message", () => {
  let closed = false;
  let selected: string | undefined;
  const handler = createDialogSelectionHandler({
    services: {},
    dialogs: { close: () => { closed = true; } },
    selectFindResult: (messageId: string, query: string) => { selected = messageId + ":" + query; },
  } as unknown as DialogSelectionDependencies);

  handler(
    { kind: "sessionFind", query: "database", index: 0 },
    { value: "message-42", label: "Update database schema", hint: "assistant" },
  );

  assert.equal(selected, "message-42:database");
  assert.equal(closed, true);
});

test("session fork selection uses the captured source session and closes the dialog", () => {
  let closed = false;
  let forkRequest: string | undefined;
  const handler = createDialogSelectionHandler({
    services: {},
    dialogs: { close: () => { closed = true; } },
    forkFromMessage: (messageId: string, sourceSessionId?: string) => { forkRequest = messageId + ":" + sourceSessionId; },
  } as unknown as DialogSelectionDependencies);

  handler(
    { kind: "sessionFork", query: "initial", index: 0, category: "source-session" },
    { value: "message-9", label: "Initial implementation" },
  );

  assert.equal(forkRequest, "message-9:source-session");
  assert.equal(closed, true);
});
