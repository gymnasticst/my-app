/** @jsxImportSource @opentui/solid */
import { createMemo } from "solid-js";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import { Dialog, DialogLayout } from "./dialog.js";
import { DialogSelect } from "./dialog-select.js";
import type { DialogItem, DialogKind, DialogState } from "../../controllers/dialog-store.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";

const DIALOG_TITLES: Record<DialogKind, string> = {
  updateAvailable: "Update available",
  palette: "Command palette",
  sessions: "Sessions",
  sessionFind: "Find in session",
  sessionFork: "Fork from message",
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
  providerAdd: "Add custom provider",
  btwAnswer: "Side question",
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

/** Owns searchable list-dialog filtering, navigation, paste and selection. */
export function SelectionDialog(props: {
  state: DialogState;
  colors: ThemeColors;
  height?: number;
  onSelect: (item: DialogItem) => void;
}) {
  const dialog = useDialog();
  const dimensions = useTerminalDimensions();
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
    const state = dialog.dialog ?? props.state;
    const limit = Math.max(1, panelHeight() - 10);
    const start = Math.min(
      Math.max(0, (state.index - limit + 1)),
      Math.max(0, items.length - limit),
    );
    return items.slice(start, start + limit).map((item, offset) => ({ item, index: start + offset }));
  });

  usePaste((event) => {
    const state = dialog.dialog;
    if (!state) return;
    const pasted = stripAnsiSequences(decodePasteBytes(event.bytes));
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    dialog.setDialog({ ...state, query: state.query + pasted, index: 0 });
  });

  useKeyboard((key) => {
    const state = dialog.dialog;
    if (!state) return;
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
      if (selected) props.onSelect(selected);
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

  const state = () => dialog.dialog ?? props.state;
  return (
    <Dialog
      width={88}
      height={panelHeight()}
      backgroundColor={props.colors.bg}
      borderColor={props.colors.border}
      onClose={() => dialog.pop()}
    >
      <DialogLayout
        title={DIALOG_TITLES[state().kind]}
        description={state().kind === "updateAvailable"
          ? `Installed ${state().category ?? "current version"} · a newer release is ready`
          : state().query ? `Filter: ${state().query}` : "Type to filter · ↑↓ select · enter confirm · esc back"}
        footer={state().kind === "updateAvailable" ? "↑↓ choose · enter confirm · esc later" : "↑↓ navigate · enter select · esc close"}
        accentColor={props.colors.accent}
        mutedColor={props.colors.dim}
        onClose={() => dialog.pop()}
      >
        <DialogSelect
          items={visibleItems()}
          selectedIndex={state().index}
          empty={filtered().length === 0}
          colors={props.colors}
          onSelect={props.onSelect}
        />
      </DialogLayout>
    </Dialog>
  );
}
