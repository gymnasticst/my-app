import type { Accessor, Setter } from "solid-js";
import type { AgentRuntime } from "../../../core/agent/runtime.js";
import type { Config } from "../../../core/config/schema.js";
import type { SnapshotStore } from "../../../core/session/snapshots.js";
import type { SessionContextValue } from "../context/session.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { GitInfo } from "../../../util/git.js";
import type { KeybindConfig } from "../../keybind.js";
import { gitDiffStat, listWorktrees } from "../../../util/git.js";
import { summarizeMessages } from "../../../core/usage/stats.js";
import { formatUsd } from "../../../core/usage/pricing.js";
import { keybindLabel } from "../../keybind.js";

export interface TuiDialogActionsOptions {
  dialogs: DialogContextValue;
  session: SessionContextValue;
  snapshots: SnapshotStore;
  agentRuntime: AgentRuntime;
  config: Config;
  directory: string;
  git: GitInfo;
  appConfig: Accessor<Config>;
  setNotice: Setter<string | undefined>;
  setError: Setter<string | undefined>;
  setPendingSnapshotId: Setter<string | undefined>;
  setPendingSnapshotAction: Setter<"undo" | "redo" | undefined>;
}

/** Owns dialog catalogs and the project/session data used to populate them. */
export function createTuiDialogActions(options: TuiDialogActionsOptions) {
  const openSessionsDialog = () => options.dialogs.open(
    { kind: "sessions", query: "", index: 0 },
    options.session.sessions.map((item) => ({
      value: item.id,
      label: item.title,
      hint: item.model ?? "no model",
    })),
  );

  const openGitStatusDialog = () => {
    if (!options.git.isRepo) {
      options.setNotice("This directory is not a Git repository.");
      return;
    }
    options.dialogs.open({ kind: "git", query: "", index: 0 }, [
      { value: "branch", label: "Branch: " + (options.git.branch ?? "detached"), hint: options.git.status ?? "clean" },
      ...(options.git.changedFiles ?? []).map((file) => ({ value: file, label: file, hint: "Changed file" })),
      ...(options.git.recentCommits ?? []).map((commit, index) => ({ value: "commit-" + index, label: commit, hint: "Recent commit" })),
    ]);
  };

  const openWorktreesDialog = async () => {
    if (!options.git.isRepo) {
      options.setError("This directory is not a Git repository.");
      return;
    }
    const worktrees = await listWorktrees(options.git.root ?? options.directory);
    if (!worktrees.length) {
      options.setNotice("No Git worktrees found.");
      return;
    }
    options.dialogs.open({ kind: "worktrees", query: "", index: 0 }, worktrees.map((worktree) => ({
      value: worktree.path,
      label: worktree.branch ?? "detached",
      hint: worktree.path + (worktree.head ? " · " + worktree.head.slice(0, 8) : ""),
    })));
  };

  const openDiffsDialog = async () => {
    if (!options.git.isRepo) {
      options.setError("This directory is not a Git repository.");
      return;
    }
    const diff = await gitDiffStat(options.directory);
    if (!diff) {
      options.setNotice("No unstaged changes.");
      return;
    }
    options.dialogs.open({ kind: "diffs", query: "", index: 0 }, diff.split(/\r?\n/).map((line, index) => ({
      value: String(index),
      label: line,
      hint: "Working tree diff",
    })));
  };

  const openToolsDialog = () => {
    const tools = options.agentRuntime.listToolDescriptions();
    options.dialogs.open({ kind: "tools", query: "", index: 0 }, tools.map((tool) => ({
      value: tool.name,
      label: tool.name,
      hint: tool.description,
    })));
  };

  const openMcpDialog = () => {
    const statuses = options.agentRuntime.mcpServerStatuses();
    if (!statuses.length) {
      options.setNotice("No MCP servers configured.");
      return;
    }
    options.dialogs.open({ kind: "mcp", query: "", index: 0 }, statuses.map((server) => ({
      value: server.name,
      label: server.name + " · " + server.kind,
      hint: server.error
        ? "error: " + server.error
        : server.tools + " tools connected" + (server.url ? " · " + server.url : server.command ? " · " + server.command.join(" ") : ""),
    })));
  };

  const openUsageDialog = () => {
    const summary = summarizeMessages([...options.session.messages], options.config.pricing);
    if (!summary.byModel.length) {
      options.setNotice("No token usage recorded in this session yet.");
      return;
    }
    const totalTokens = summary.input + summary.output;
    options.dialogs.open({ kind: "usage", query: "", index: 0 }, [
      {
        value: "total",
        label: summary.messages + " responses · " + totalTokens.toLocaleString() + " tokens",
        hint: formatUsd(summary.cost) + (summary.priced ? "" : " · some models unpriced"),
      },
      ...summary.byModel.map((entry) => ({
        value: entry.model,
        label: entry.model,
        hint: entry.messages + " responses · " + (entry.input + entry.output).toLocaleString() + " tokens · " + formatUsd(entry.cost),
      })),
    ]);
  };

  const openTimelineDialog = () => {
    const sessionId = options.session.activeSession?.id;
    if (!sessionId) {
      options.setError("Open a session before viewing its timeline.");
      return;
    }
    const snapshots = options.snapshots.list(sessionId);
    if (!snapshots.length) {
      options.setError("No file checkpoints in this session yet.");
      return;
    }
    options.dialogs.open({ kind: "timeline", query: "", index: 0 }, snapshots.map((snapshot) => ({
      value: snapshot.id,
      label: snapshot.id.slice(-8) + " · " + snapshot.files.length + " file(s)",
      hint: snapshot.state + " · " + new Date(snapshot.createdAt).toLocaleString(),
    })));
  };

  const requestSnapshotAction = (action: "undo" | "redo") => {
    const sessionId = options.session.activeSession?.id;
    if (!sessionId) {
      options.setError("Open a session before using " + action + ".");
      return;
    }
    const snapshot = action === "undo"
      ? options.snapshots.lastActive(sessionId)
      : options.snapshots.lastUndone(sessionId);
    if (!snapshot) {
      options.setError(action === "undo" ? "Nothing to undo in this session." : "Nothing to redo in this session.");
      return;
    }
    options.setPendingSnapshotId(snapshot.id);
    options.setPendingSnapshotAction(action);
    options.dialogs.open({ kind: "timelineActions", query: "", index: 0 }, [
      { value: "confirm", label: action === "undo" ? "Confirm undo" : "Confirm redo", hint: snapshot.files.length + " file(s) will be restored" },
      { value: "cancel", label: "Cancel" },
    ]);
  };

  const openHelpDialog = () => {
    const bindings = options.appConfig().keybinds as KeybindConfig | undefined;
    const actions: Array<[string, string]> = [
      ["Command palette", "command.palette.show"],
      ["Sessions", "open.menu"],
      ["New session", "session.new"],
      ["Choose model", "model.list"],
      ["Choose agent", "agent.list"],
      ["Open external editor", "editor.open"],
      ["Switch theme", "theme.switch"],
      ["Open settings", "settings.open"],
      ["Export session", "session.export"],
      ["Timeline", "session.timeline"],
      ["Shell mode", "prompt.shell.toggle"],
      ["Fork from message", "session.fork"],
      ["Undo checkpoint", "session.undo"],
      ["Redo checkpoint", "session.redo"],
      ["Next tab", "session.tab.next"],
      ["Previous tab", "session.tab.previous"],
      ["Close tab", "session.tab.close"],
      ["Reopen closed tab", "session.tab.reopen"],
      ...Array.from({ length: 10 }, (_, index) => ["Select tab " + (index + 1), "session.tab.select." + (index + 1)] as [string, string]),
      ["Interrupt agent", "session.interrupt"],
      ["Scroll up", "session.page.up"],
      ["Scroll down", "session.page.down"],
    ];
    options.dialogs.open({ kind: "help", query: "", index: 0 }, actions.map(([label, id]) => ({
      value: id,
      label,
      hint: keybindLabel(bindings, id),
    })));
  };

  const openPaletteDialog = () => options.dialogs.open({ kind: "palette", query: "", index: 0 }, [
    { value: "sessions", label: "Sessions", hint: "Browse recent sessions" },
    { value: "models", label: "Models", hint: "Choose a model" },
    { value: "providers", label: "Providers", hint: "Browse providers and discover models" },
    { value: "mcp", label: "MCP servers", hint: "Connection status and exposed tools" },
    { value: "tools", label: "Tools", hint: "Browse built-in and MCP tools" },
    { value: "git", label: "Git status", hint: "Branch, changes and recent commits" },
    { value: "diffs", label: "Diff summary", hint: "Inspect unstaged change summary" },
    { value: "worktrees", label: "Worktrees", hint: "Browse linked Git worktrees" },
    { value: "agents", label: "Agents", hint: "Choose an agent" },
    { value: "editor", label: "External editor", hint: "Edit the current prompt in $EDITOR" },
    { value: "themes", label: "Themes", hint: "Change appearance" },
    { value: "settings", label: "Settings", hint: "Configure the TUI" },
    { value: "timeline", label: "Timeline", hint: "Undo and redo file checkpoints" },
    { value: "fork", label: "Fork from message", hint: "Create a child session from a selected message" },
    { value: "usage", label: "Usage", hint: "Token counts and estimated model cost" },
    { value: "undo", label: "Undo", hint: "Restore the latest file checkpoint" },
    { value: "redo", label: "Redo", hint: "Re-apply an undone checkpoint" },
    { value: "export", label: "Export session", hint: "Write Markdown or JSON to .codeagent/exports" },
    { value: "help", label: "Keyboard shortcuts", hint: "Show keybindings" },
  ]);

  return {
    openSessionsDialog,
    openGitStatusDialog,
    openWorktreesDialog,
    openDiffsDialog,
    openToolsDialog,
    openMcpDialog,
    openUsageDialog,
    openTimelineDialog,
    requestSnapshotAction,
    openHelpDialog,
    openPaletteDialog,
  };
}
