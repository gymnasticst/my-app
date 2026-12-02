/** @jsxImportSource @opentui/solid */
import { Show, createMemo } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
import { Dialog, DialogLayout } from "./dialog.js";
import { DialogSelect } from "./dialog-select.js";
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
  const dimensions = useTerminalDimensions();
  const panelHeight = () => Math.max(1, Math.min(props.height ?? 18, dimensions().height - 2));
  const visibleDialog = createMemo(() => {
    const state = dialog.dialog;
    return state?.kind === "providerAuth" ? undefined : state;
  });

  return (
    <Show when={visibleDialog()}>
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
              colors={props.colors}
              height={panelHeight()}
              onSelect={props.onSelect}
            />
          </DialogLayout>
        </Dialog>
      )}
    </Show>
  );
}
