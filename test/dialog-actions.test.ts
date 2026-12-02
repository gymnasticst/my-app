import assert from "node:assert/strict";
import test from "node:test";
import {
  createTuiDialogActions,
  type TuiDialogActionsOptions,
} from "../src/tui/solid/controllers/dialog-actions.js";

test("dialog actions build session and command catalogs and report unavailable project/session views", () => {
  const opened: Array<{ kind: string; items: Array<{ value: string; label: string; hint?: string }> }> = [];
  let notice: string | undefined;
  let error: string | undefined;
  const actions = createTuiDialogActions({
    dialogs: {
      open: (state, items) => opened.push({ kind: state.kind, items }),
    },
    session: {
      sessions: [{ id: "session-1", title: "Current task", model: "openai/gpt-4o" }],
      messages: [],
      activeSession: undefined,
    },
    snapshots: {},
    agentRuntime: {
      listToolDescriptions: () => [],
      mcpServerStatuses: () => [],
    },
    config: {},
    directory: "/workspace/project",
    git: { isRepo: false },
    appConfig: () => ({}),
    setNotice: (value) => { notice = typeof value === "function" ? value(notice) : value; },
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
    setPendingSnapshotId: () => undefined,
    setPendingSnapshotAction: () => undefined,
  } as unknown as TuiDialogActionsOptions);

  actions.openSessionsDialog();
  assert.equal(opened.at(-1)?.kind, "sessions");
  assert.deepEqual(opened.at(-1)?.items, [{
    value: "session-1",
    label: "Current task",
    hint: "openai/gpt-4o",
  }]);

  actions.openGitStatusDialog();
  assert.equal(notice, "This directory is not a Git repository.");

  actions.openTimelineDialog();
  assert.equal(error, "Open a session before viewing its timeline.");

  actions.openPaletteDialog();
  assert.equal(opened.at(-1)?.kind, "palette");
  assert.ok(opened.at(-1)?.items.some((item) => item.value === "providers"));
  assert.ok(opened.at(-1)?.items.some((item) => item.value === "timeline"));
});
