/** @jsxImportSource @opentui/solid */
import { useTerminalDimensions } from "@opentui/solid";
import { DialogLayout } from "../ui/dialog.js";
import { DialogSelect } from "../ui/dialog-select.js";
import type { DialogItem, DialogKind, DialogState } from "../context/dialog.js";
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

/** Renders the selected route's dialog content using the shared selection primitive. */
export function SelectionDialog(props: {
  state: DialogState;
  colors: ThemeColors;
  height?: number;
  onSelect: (item: DialogItem) => void;
}) {
  const dialog = useDialog();
  const dimensions = useTerminalDimensions();
  const panelHeight = () => Math.max(1, Math.min(props.height ?? 18, dimensions().height - 2));
  const state = () => dialog.dialog ?? props.state;

  return (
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
        options={dialog.dialogItems}
        query={state().query}
        selectedIndex={state().index}
        height={Math.max(1, panelHeight() - 10)}
        colors={props.colors}
        onQueryChange={(query) => dialog.setDialog({ ...state(), query, index: 0 })}
        onIndexChange={(index) => dialog.setDialog({ ...state(), index })}
        onSelect={props.onSelect}
      />
    </DialogLayout>
  );
}
