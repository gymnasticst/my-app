/** @jsxImportSource @opentui/solid */
import { Show, Match, Switch, createMemo, createEffect } from "solid-js";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import { Dialog, DialogLayout } from "./dialog.js";
import { DialogSelect } from "./dialog-select.js";
import type { DialogItem, DialogKind, DialogState } from "../../controllers/dialog-store.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";
import { recordTuiTestState } from "../../test-state.js";

const DIALOG_TITLES: Record<DialogKind, string> = {
  palette: "Command palette",
  sessions: "Sessions",
  sessionActions: "Session actions",
  sessionRename: "Rename session",
  sessionDeleteConfirm: "Delete session?",
  models: "Select model",
  theme: "Themes",
  agents: "Agents",
  settings: "Settings",
  keybindEdit: "Edit keybinding",
  mcp: "MCP servers",
  mcpAddName: "Add MCP server",
  mcpAddCommand: "MCP command",
  mcpAddRemoteName: "Remote MCP server",
  mcpAddRemoteUrl: "Remote MCP URL",
  providers: "Providers",
  providerAuth: "Connect provider",
  status: "Status",
  usage: "Usage",
  timeline: "Session timeline",
  timelineActions: "Checkpoint action",
  worktrees: "Git worktrees",
  diffs: "Changed files",
  diffView: "File diff",
  git: "Git status",
  tools: "Available tools",
  help: "Keyboard shortcuts",
};

export function DialogHost(props: {
  colors: ThemeColors;
  height?: number;
  authProvider?: string;
  secretLength: number;
  onAuthCancel: () => void;
  onSelect: (state: DialogState, item: DialogItem) => void;
}) {
  const dialog = useDialog();
  const dimensions = useTerminalDimensions();
  const providerAuth = createMemo(() => dialog.dialog?.kind === "providerAuth");
  const selectionDialog = createMemo(() => {
    const state = dialog.dialog;
    return state && state.kind !== "providerAuth" ? state : undefined;
  });
  const panelHeight = () => Math.max(1, Math.min(props.height ?? 18, dimensions().height - 2));
  const filtered = createMemo(() => {
    const query = dialog.dialog?.query.trim().toLowerCase() ?? "";
    if (!query) return dialog.dialogItems;
    return dialog.dialogItems.filter((item) =>
      `${item.label} ${item.value} ${item.hint ?? ""}`.toLowerCase().includes(query),
    );
  });
  const visibleItems = createMemo(() => {
    const items = filtered();
    const state = dialog.dialog;
    const limit = Math.max(1, panelHeight() - 10);
    const start = Math.min(
      Math.max(0, (state?.index ?? 0) - limit + 1),
      Math.max(0, items.length - limit),
    );
    return items.slice(start, start + limit).map((item, offset) => ({ item, index: start + offset }));
  });

  usePaste((event) => {
    const state = dialog.dialog;
    if (!state || state.kind === "providerAuth") return;
    const pasted = stripAnsiSequences(decodePasteBytes(event.bytes));
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    dialog.setDialog({ ...state, query: state.query + pasted, index: 0 });
  });

  useKeyboard((key) => {
    const state = dialog.dialog;
    if (!state || state.kind === "providerAuth") return;
    if (key.name === "escape") {
      key.preventDefault();
      key.stopPropagation();
      dialog.pop();
      return;
    }
    if (key.name === "up" || key.name === "down") {
      key.preventDefault();
      key.stopPropagation();
      const count = filtered().length;
      if (!count) return;
      const index = (state.index + (key.name === "up" ? -1 : 1) + count) % count;
      dialog.setDialog({ ...state, index });
      return;
    }
    if (key.name === "return") {
      key.preventDefault();
      key.stopPropagation();
      const selected = filtered()[state.index];
      if (selected) props.onSelect(state, selected);
      return;
    }
    if (key.name === "backspace") {
      key.preventDefault();
      key.stopPropagation();
      dialog.setDialog({ ...state, query: state.query.slice(0, -1), index: 0 });
      return;
    }
    if (!key.ctrl && !key.meta && !key.super && !key.hyper) {
      const typed = key.name === "space" ? " " : key.sequence;
      if (typed && typed.length === 1 && typed >= " ") {
        key.preventDefault();
        key.stopPropagation();
        dialog.setDialog({ ...state, query: state.query + typed, index: 0 });
      }
    }
  });

  createEffect(() => {
    const state = dialog.dialog;
    recordTuiTestState("dialog-host-state", { kind: state?.kind ?? "closed" });
  });
  return (
    <Switch>
      <Match when={providerAuth()}>
        <Dialog
          width={72}
          height={Math.max(1, Math.min(10, dimensions().height - 2))}
          backgroundColor={props.colors.bg}
          borderColor={props.colors.accent}
          onClose={props.onAuthCancel}
        >
          <DialogLayout
            title={`API key · ${props.authProvider ?? "provider"}`}
            description="Credentials are stored in the local auth store."
            footer="Enter: save securely · Esc: cancel"
            accentColor={props.colors.accent}
            mutedColor={props.colors.dim}
            onClose={props.onAuthCancel}
          >
            <text fg={props.colors.text}>{"•".repeat(props.secretLength)}▌</text>
          </DialogLayout>
        </Dialog>
      </Match>
      <Match when={selectionDialog()}>
        {(state) => (
          <Dialog
            width={88}
            height={panelHeight()}
            backgroundColor={props.colors.bg}
            borderColor={props.colors.border}
            onClose={() => dialog.pop()}
          >
            <DialogLayout
              title={DIALOG_TITLES[state().kind]}
              description={state().query ? `Filter: ${state().query}` : "Type to filter · ↑↓ select · enter confirm · esc back"}
              footer="↑↓ navigate · enter select · esc close"
              accentColor={props.colors.accent}
              mutedColor={props.colors.dim}
              onClose={() => dialog.pop()}
            >
              <DialogSelect
                items={visibleItems()}
                selectedIndex={state().index}
                empty={filtered().length === 0}
                colors={props.colors}
                onSelect={(item) => props.onSelect(state(), item)}
              />
            </DialogLayout>
          </Dialog>
        )}
      </Match>
    </Switch>
  );
}
