import type { Accessor, Setter } from "solid-js";
import type { AgentRuntime } from "../../../core/agent/runtime.js";
import type { ProviderCoreRuntime } from "../../../core/providers/provider-core-runtime.js";
import type { GoalState } from "../../../core/session/model.js";
import type { CommandDefinition } from "../../../core/commands/loader.js";
import type { GitInfo } from "../../../util/git.js";
import type { SessionContextValue } from "../context/session.js";
import type { DialogContextValue } from "../context/dialog.js";
import { loadImage } from "../../../core/attachments.js";
import { renderCommand } from "../../../core/commands/loader.js";
import { INIT_PROMPT } from "../../../cli/commands/init.js";
import { recordTuiTestState } from "../../test-state.js";

export interface SlashCommandDependencies {
  directory: string;
  git: GitInfo;
  providerCore: ProviderCoreRuntime;
  agentRuntime: AgentRuntime;
  setGoal: Setter<GoalState | undefined>;
  session: SessionContextValue;
  dialogs: DialogContextValue;
  fileCommands: readonly CommandDefinition[];
  agentName: Accessor<string>;
  model: Accessor<string | undefined>;
  attachments: Accessor<string[]>;
  setAttachments: Setter<string[]>;
  setNotice: Setter<string | undefined>;
  setError: Setter<string | undefined>;
  setShowReasoning: Setter<boolean>;
  setExpanded: Setter<boolean>;
  setPendingDeleteSessionId: Setter<string | undefined>;
  createNewSession(): void;
  openSessionsDialog(): void;
  applyModel(value: string): void;
  openModelsDialog(): void;
  applyAgent(value: string): void;
  openAgentsDialog(): void;
  applyTheme(value: string): void;
  openThemesDialog(): void;
  openSettingsDialog(): void;
  openProvidersDialog(): void;
  openGitStatusDialog(): void;
  openDiffsDialog(): Promise<void> | void;
  openWorktreesDialog(): Promise<void> | void;
  openMcpDialog(): void;
  openToolsDialog(): void;
  openUsageDialog(): void;
  openPromptEditor(): Promise<void> | void;
  openTimelineDialog(): void;
  openForkDialog(): void;
  requestSnapshotAction(action: "undo" | "redo"): void;
  exportSession(format: "markdown" | "json"): void;
  openHelpDialog(): void;
  submit(prompt: string): void;
  destroyRenderer(): void;
}

/** Routes slash commands to the existing CodeAgent services and TUI actions. */
export function createSlashCommandHandler(deps: SlashCommandDependencies) {
  return (command: string): void => {
    const [name, ...rest] = command.slice(1).trim().split(/\s+/);
    const arg = rest.join(" ").trim();
    recordTuiTestState("slash-command", { name: name ?? "" });
    switch (name) {
      case "goal": {
        const active = deps.session.activeSession;
        if (!active) { deps.setError("Open a session before setting a goal."); return; }
        const current = deps.agentRuntime.store.getGoal(active.id);
        const [action] = arg.split(/\s+/);
        if (!arg) {
          deps.setError(undefined);
          deps.setNotice(current ? "Goal · " + current.status + " · " + current.objective : "No goal set. Use /goal <objective>.");
          return;
        }
        if (["pause", "resume", "complete", "clear"].includes(action ?? "")) {
          if (!current) { deps.setError("There is no goal to " + action + "."); return; }
          if (action === "clear") {
            deps.agentRuntime.store.clearGoal(active.id);
            deps.setGoal(undefined);
            deps.setNotice("Goal cleared.");
          } else {
            const status = action === "pause" ? "paused" : action === "resume" ? "active" : "complete";
            const updated = deps.agentRuntime.store.setGoal(active.id, { ...current, status, updatedAt: Date.now() });
            deps.setGoal(updated);
            deps.setNotice("Goal " + status + ": " + updated.objective);
          }
          deps.setError(undefined);
          return;
        }
        if (arg.length > 500) { deps.setError("Goal must be 500 characters or fewer."); return; }
        const now = Date.now();
        const created = deps.agentRuntime.store.setGoal(active.id, {
          objective: arg, status: "active", createdAt: current?.createdAt ?? now, updatedAt: now,
        });
        deps.setGoal(created);
        deps.setError(undefined);
        deps.setNotice("Goal set: " + created.objective);
        return;
      }
      case "btw": {
        const active = deps.session.activeSession;
        if (!active) {
          deps.setError("Open a session before asking /btw.");
          return;
        }
        if (!arg) {
          deps.setError("Usage: /btw <side question>");
          return;
        }
        deps.setError(undefined);
        deps.setNotice("Answering side question…");
        void deps.agentRuntime.askSideQuestion({ sessionId: active.id, prompt: arg }).then((answer) => {
          deps.setNotice(undefined);
          deps.dialogs.open(
            { kind: "btwAnswer", query: "", index: 0, category: arg },
            [{ value: "answer", label: answer }],
          );
        }).catch((cause) => {
          deps.setNotice(undefined);
          deps.setError(cause instanceof Error ? cause.message : String(cause));
        });
        return;
      }
      case "new":
      case "clear":
        deps.createNewSession();
        return;
      case "sessions":
      case "resume":
      case "continue":
        deps.openSessionsDialog();
        return;
      case "model":
      case "models":
        if (arg) deps.applyModel(arg);
        else deps.openModelsDialog();
        return;
      case "agent":
        if (arg) deps.applyAgent(arg);
        else deps.openAgentsDialog();
        return;
      case "theme":
      case "themes":
        if (arg) deps.applyTheme(arg);
        else deps.openThemesDialog();
        return;
      case "settings":
        deps.openSettingsDialog();
        return;
      case "providers":
      case "connect":
        deps.openProvidersDialog();
        return;
      case "git":
        deps.openGitStatusDialog();
        return;
      case "diffs":
        void deps.openDiffsDialog();
        return;
      case "worktrees":
        void deps.openWorktreesDialog();
        return;
      case "mcp":
        deps.openMcpDialog();
        return;
      case "tools":
        deps.openToolsDialog();
        return;
      case "usage":
      case "stats":
        deps.openUsageDialog();
        return;
      case "status": {
        const active = deps.session.activeSession;
        deps.setNotice([
          "Project: " + deps.directory,
          "Session: " + (active?.title ?? "none"),
          "Agent: " + deps.agentName(),
          "Model: " + (deps.model() ?? "not selected"),
          "Git: " + (deps.git.isRepo ? (deps.git.branch ?? "detached") + " · " + (deps.git.status ?? "unknown") : "not a repository"),
        ].join(" · "));
        deps.setError(undefined);
        return;
      }
      case "disconnect":
        if (!arg) {
          deps.setError("Usage: /disconnect <provider>");
          return;
        }
        void deps.providerCore.disconnect(arg).then((disconnected) => {
          recordTuiTestState("provider-disconnect-result", { provider: arg, disconnected });
          if (disconnected) {
            deps.setNotice("Disconnected provider " + arg + ".");
            deps.setError(undefined);
          } else {
            deps.setError("No stored credential found for " + arg + ".");
          }
        }).catch((cause) => {
          recordTuiTestState("provider-disconnect-error", {
            provider: arg,
            error: cause instanceof Error ? cause.message : String(cause),
          });
          deps.setError(cause instanceof Error ? cause.message : String(cause));
        });
        return;
      case "reasoning":
      case "thinking":
        deps.setShowReasoning((value) => !value);
        return;
      case "expand":
      case "details":
        deps.setExpanded((value) => !value);
        return;
      case "editor":
        void deps.openPromptEditor();
        return;
      case "image":
        if (!arg) {
          deps.setError(deps.attachments().length ? "Attached: " + deps.attachments().join(", ") : "Usage: /image <path>");
          return;
        }
        try {
          const image = loadImage(arg, deps.directory);
          deps.setAttachments((items) => [...items, image.path ?? arg]);
          deps.setError(undefined);
        } catch (cause) {
          deps.setError(cause instanceof Error ? cause.message : String(cause));
        }
        return;
      case "init":
        deps.submit(INIT_PROMPT);
        return;
      case "rename": {
        const activeId = deps.session.activeSession?.id;
        if (!activeId || !arg) {
          deps.setError("Usage: /rename <new session title>");
          return;
        }
        if (deps.session.rename(activeId, arg)) {
          deps.setNotice("Session renamed to " + arg);
          deps.setError(undefined);
        } else {
          deps.setError("Could not rename this session.");
        }
        return;
      }
      case "delete": {
        const activeId = deps.session.activeSession?.id;
        if (!activeId) {
          deps.setError("No active session to delete.");
          return;
        }
        deps.setPendingDeleteSessionId(activeId);
        deps.dialogs.open({ kind: "sessionDeleteConfirm", query: "", index: 0 }, [
          { value: "confirm", label: "Delete session", hint: "This permanently deletes the session and its messages" },
          { value: "cancel", label: "Cancel" },
        ]);
        return;
      }
      case "fork":
        deps.openForkDialog();
        return;
      case "timeline":
        deps.openTimelineDialog();
        return;
      case "undo":
        deps.requestSnapshotAction("undo");
        return;
      case "redo":
        deps.requestSnapshotAction("redo");
        return;
      case "export":
        deps.exportSession(arg.toLowerCase() === "json" ? "json" : "markdown");
        return;
      case "commands":
        deps.setError(deps.fileCommands.length
          ? "Commands: " + deps.fileCommands.map((item) => "/" + item.name).join(", ")
          : "No file commands found.");
        return;
      case "help":
        deps.openHelpDialog();
        return;
      case "quit":
      case "exit":
      case "q":
        deps.destroyRenderer();
        return;
      default: {
        const fileCommand = deps.fileCommands.find((item) => item.name === name);
        if (fileCommand) {
          deps.submit(renderCommand(fileCommand, arg));
          return;
        }
        deps.setError("Unknown command /" + name + " — press Ctrl+P for the command palette.");
      }
    }
  };
}
