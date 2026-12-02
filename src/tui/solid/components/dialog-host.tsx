/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo } from "solid-js";
import { useKeyboard, usePaste, useRenderer } from "@opentui/solid";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import type { DialogItem, DialogKind, DialogState } from "../../controllers/dialog-store.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";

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
  onSelect: (state: DialogState, item: DialogItem) => void;
}) {
  const dialog = useDialog();
  const renderer = useRenderer();
  const visibleDialog = createMemo(() => {
    const state = dialog.dialog;
    return state?.kind === "providerAuth" ? undefined : state;
  });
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
    const limit = Math.max(1, (props.height ?? 12) - 3);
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
      const focused = renderer.currentFocusedRenderable;
      dialog.pop();
      queueMicrotask(() => {
        if (focused && !focused.isDestroyed) {
          focused.blur();
          focused.focus();
        }
        renderer.requestRender();
      });
      return;
    }
    if (key.name === "up" || key.name === "down") {
      key.preventDefault();
      key.stopPropagation();
      const count = filtered().length;
      if (!count) return;
      const delta = key.name === "up" ? -1 : 1;
      const index = (state.index + delta + count) % count;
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

  return (
    <Show when={visibleDialog()}>
      {(state) => (
        <box
          borderStyle="rounded"
          borderColor={props.colors.border}
          paddingLeft={1}
          paddingRight={1}
          flexDirection="column"
          height={props.height ?? 12}
          overflow="hidden"
        >
          <text fg={props.colors.accent} wrapMode="none" truncate>{DIALOG_TITLES[state().kind]}</text>
          <text fg={props.colors.dim} wrapMode="none" truncate>
            {state().query ? `Filter: ${state().query}` : "Type to filter · ↑↓ select · enter confirm · esc back"}
          </text>
          <For each={visibleItems()}>
            {(entry) => (
              <text wrapMode="none" truncate onMouseUp={() => props.onSelect(state(), entry.item)}>
                <span style={{
                  fg: entry.index === state().index ? props.colors.selectionText : props.colors.text,
                  bg: entry.index === state().index ? props.colors.accent : undefined,
                }}>
                  {entry.index === state().index ? "› " : "  "}{entry.item.label}{entry.item.hint ? `  · ${entry.item.hint}` : ""}
                </span>
              </text>
            )}
          </For>
          <Show when={filtered().length === 0}>
            <text fg={props.colors.dim}>No matching items</text>
          </Show>
        </box>
      )}
    </Show>
  );
}
