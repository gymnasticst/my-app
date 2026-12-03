import type { Accessor, Setter } from "solid-js";
import type { Config } from "../../../core/config/schema.js";
import type { AgentDefinition } from "../../../core/agent/agents.js";
import type { SessionMessage } from "../../../core/session/model.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { SessionStore } from "../../../core/session/db.js";
import type { SnapshotStore } from "../../../core/session/snapshots.js";
import type { DialogItem, DialogState } from "../../controllers/dialog-store.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { RouteContextValue } from "../context/route.js";
import type { SessionContextValue } from "../context/session.js";
import type { Theme } from "../../themes.js";
import { readSettings, writeSettings } from "../../../core/config/loader.js";
import { getTheme } from "../../themes.js";

export interface DialogSelectionServices {
  snapshots: SnapshotStore;
  providers: ProviderRegistry;
  store: SessionStore;
  config: Config;
  agents: Map<string, AgentDefinition>;
}

export interface DialogSelectionDependencies {
  onUpgrade(): void;
  services: DialogSelectionServices;
  dialogs: DialogContextValue;
  session: SessionContextValue;
  route: RouteContextValue;
  busy: Accessor<boolean>;
  pendingDeleteSessionId: Accessor<string | undefined>;
  pendingSnapshotId: Accessor<string | undefined>;
  pendingSnapshotAction: Accessor<"undo" | "redo" | undefined>;
  theme: Accessor<Theme>;
  appConfig: Accessor<Config>;
  setAttachments: Setter<string[]>;
  clearQueuedPrompts(): void;
  cancelRun(): void;
  setOpenSessionIds: Setter<string[]>;
  setClosedSessionIds: Setter<string[]>;
  setMessages: Setter<SessionMessage[]>;
  setNotice: Setter<string | undefined>;
  setError: Setter<string | undefined>;
  setPendingDeleteSessionId: Setter<string | undefined>;
  setPendingSnapshotId: Setter<string | undefined>;
  setPendingSnapshotAction: Setter<"undo" | "redo" | undefined>;
  setAgentName: Setter<string>;
  setTheme: Setter<Theme>;
  openSessionsDialog(): void;
  openModelsDialog(): void;
  openProvidersDialog(): void;
  selectProvider(providerId: string): void;
  openAgentsDialog(): void;
  openThemesDialog(): void;
  openSettingsDialog(): void;
  openGitStatusDialog(): void;
  openToolsDialog(): void;
  openMcpDialog(): void;
  openUsageDialog(): void;
  openTimelineDialog(): void;
  openHelpDialog(): void;
  openDiffsDialog(): Promise<void> | void;
  openWorktreesDialog(): Promise<void> | void;
  openPromptEditor(): Promise<void> | void;
  requestSnapshotAction(action: "undo" | "redo"): void;
  exportSession(format: "markdown" | "json"): void;
  applySetting(id: string): void;
  selectModel(value: string): boolean;
  switchSession(id: string): void;
  selectFindResult(messageId: string, query: string): void;
  openForkDialog(): void;
  forkFromMessage(messageId: string, sourceSessionId?: string): void;
}

export function createDialogSelectionHandler(deps: DialogSelectionDependencies) {
  const {
    onUpgrade, dialogs, session, route, busy,
    pendingDeleteSessionId, pendingSnapshotId, pendingSnapshotAction,
    setAttachments, clearQueuedPrompts, cancelRun,
    setOpenSessionIds, setClosedSessionIds, setMessages,
    setNotice, setError, setPendingDeleteSessionId, setPendingSnapshotId,
    setPendingSnapshotAction, selectModel, selectProvider,
    setAgentName, setTheme, theme, appConfig, applySetting,
    openSessionsDialog, openModelsDialog, openProvidersDialog, openAgentsDialog,
    openThemesDialog, openSettingsDialog, openGitStatusDialog, openToolsDialog,
    openMcpDialog, openUsageDialog, openTimelineDialog, openHelpDialog,
    openDiffsDialog, openWorktreesDialog, openPromptEditor, requestSnapshotAction,
    exportSession, switchSession, selectFindResult, openForkDialog, forkFromMessage,
  } = deps;
  const props = deps.services;

  return (state: DialogState, item: DialogItem) => {
          if (state.kind === "updateAvailable") {
            dialogs.pop();
            if (item.value === "update") onUpgrade();
            return;
          }
          if (state.kind === "palette") {
            dialogs.close();
            if (item.value === "sessions") openSessionsDialog();
            else if (item.value === "models") openModelsDialog();
            else if (item.value === "providers") openProvidersDialog();
            else if (item.value === "mcp") openMcpDialog();
            else if (item.value === "tools") openToolsDialog();
            else if (item.value === "git") openGitStatusDialog();
            else if (item.value === "diffs") void openDiffsDialog();
            else if (item.value === "worktrees") void openWorktreesDialog();
            else if (item.value === "agents") openAgentsDialog();
            else if (item.value === "editor") void openPromptEditor();
            else if (item.value === "themes") openThemesDialog();
            else if (item.value === "settings") openSettingsDialog();
            else if (item.value === "timeline") openTimelineDialog();
            else if (item.value === "fork") openForkDialog();
            else if (item.value === "usage") openUsageDialog();
            else if (item.value === "undo") requestSnapshotAction("undo");
            else if (item.value === "redo") requestSnapshotAction("redo");
            else if (item.value === "export") exportSession("markdown");
            else if (item.value === "help") openHelpDialog();
            return;
          }
          if (state.kind === "sessionDeleteConfirm") {
            const sessionId = pendingDeleteSessionId();
            dialogs.close();
            if (item.value === "confirm" && sessionId) {
              const wasActive = session.activeSession?.id === sessionId;
              if (wasActive) {
                if (busy()) cancelRun();
                else clearQueuedPrompts();
                setAttachments([]);
              }
              if (session.delete(sessionId)) {
                setOpenSessionIds((ids) => ids.filter((id) => id !== sessionId));
                setClosedSessionIds((ids) => ids.filter((id) => id !== sessionId));
                if (wasActive) {
                  const next = session.activeSession;
                  if (next) {
                    setOpenSessionIds((ids) => ids.includes(next.id) ? ids : [...ids, next.id].slice(-10));
                    route.navigate({ type: "session", sessionId: next.id });
                    setMessages([...session.messages]);
                  } else {
                    route.navigate({ type: "home" });
                    setMessages([]);
                  }
                }
                setNotice("Session deleted.");
                setError(undefined);
              }
            }
            setPendingDeleteSessionId(undefined);
            return;
          }
          if (state.kind === "mcp") {
            setNotice(item.hint ?? item.label);
            dialogs.close();
            return;
          }
          if (state.kind === "tools") {
            setNotice(item.label + ": " + (item.hint ?? ""));
            dialogs.close();
            return;
          }
          if (state.kind === "git" || state.kind === "diffs" || state.kind === "worktrees") {
            setNotice(item.label + (item.hint ? " · " + item.hint : ""));
            dialogs.close();
            return;
          }
          if (state.kind === "timeline") {
            const snapshot = props.snapshots.get(item.value);
            if (!snapshot) {
              setError("Checkpoint no longer exists.");
              dialogs.close();
              return;
            }
            setPendingSnapshotId(snapshot.id);
            setPendingSnapshotAction(snapshot.state === "active" ? "undo" : "redo");
            dialogs.close();
            dialogs.open({ kind: "timelineActions", query: "", index: 0 }, [
              { value: "confirm", label: snapshot.state === "active" ? "Confirm undo" : "Confirm redo", hint: snapshot.files.length + " file(s) will be restored" },
              { value: "cancel", label: "Cancel" },
            ]);
            return;
          }
          if (state.kind === "timelineActions") {
            const snapshotId = pendingSnapshotId();
            const action = pendingSnapshotAction();
            dialogs.close();
            if (item.value === "confirm" && snapshotId && action) {
              try {
                const result = action === "undo"
                  ? props.snapshots.undoSnapshot(snapshotId)
                  : props.snapshots.redoSnapshot(snapshotId);
                session.refresh();
                setMessages([...session.messages]);
                setNotice((action === "undo" ? "Undid " : "Redid ") + result.snapshot.files.length + " file(s).");
                setError(undefined);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause));
              }
            }
            setPendingSnapshotId(undefined);
            setPendingSnapshotAction(undefined);
            return;
          }
          if (state.kind === "sessionFork") {
            forkFromMessage(item.value, state.category);
            dialogs.close();
            return;
          }
          if (state.kind === "sessionFind") {
            selectFindResult(item.value, state.query);
            dialogs.close();
            return;
          }
          if (state.kind === "sessions") {
            switchSession(item.value);
          } else if (state.kind === "providers") {
            if (item.value === "__add_custom_provider__") {
              dialogs.open({ kind: "providerAdd", query: "", index: 0 }, []);
              return;
            }
            selectProvider(item.value);
            return;
          } else if (state.kind === "models") {
            if (!selectModel(item.value)) return;
          } else if (state.kind === "settings") {
            applySetting(item.value);
            openSettingsDialog();
            return;
          } else if (state.kind === "theme") {
            const selected = getTheme(item.value);
            setTheme(selected);
            try {
              writeSettings({ ...readSettings(), theme: selected.name });
            } catch (cause) {
              setError(`Theme applied, but settings were not saved: ${cause instanceof Error ? cause.message : String(cause)}`);
            }
          } else if (state.kind === "agents") {
            const selected = props.agents.get(item.value);
            if (selected && selected.mode !== "subagent") {
              setAgentName(selected.name);
              const id = session.activeSession?.id;
              if (id) props.store.updateSession(id, { agent: selected.name });
            }
          }
          dialogs.close();
  };
}
