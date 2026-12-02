import type { Accessor, Setter } from "solid-js";
import type { Config } from "../../../core/config/schema.js";
import type { AgentDefinition } from "../../../core/agent/agents.js";
import type { SessionMessage } from "../../../core/session/model.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { SessionStore } from "../../../core/session/db.js";
import type { SnapshotStore } from "../../../core/session/snapshots.js";
import type { DialogItem, DialogState } from "../../controllers/dialog-store.js";
import type { AgentContextValue } from "../context/agent.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { PermissionContextValue } from "../context/permission.js";
import type { RouteContextValue } from "../context/route.js";
import type { SessionContextValue } from "../context/session.js";
import type { Theme } from "../../themes.js";
import { readGlobalConfigFile, readSettings, writeGlobalConfig, writeSettings } from "../../../core/config/loader.js";
import { getTheme } from "../../themes.js";
import { settingValue, uiSettings, updateSetting } from "../../settings.js";

export interface DialogSelectionServices {
  snapshots: SnapshotStore;
  providers: ProviderRegistry;
  store: SessionStore;
  config: Config;
  agents: Map<string, AgentDefinition>;
}

export interface DialogSelectionDependencies {
  services: DialogSelectionServices;
  dialogs: DialogContextValue;
  session: SessionContextValue;
  agent: AgentContextValue;
  permission: PermissionContextValue;
  route: RouteContextValue;
  busy: Accessor<boolean>;
  pendingDeleteSessionId: Accessor<string | undefined>;
  pendingSnapshotId: Accessor<string | undefined>;
  pendingSnapshotAction: Accessor<"undo" | "redo" | undefined>;
  theme: Accessor<Theme>;
  appConfig: Accessor<Config>;
  setQueuedPrompts: Setter<Array<{ prompt: string; images: string[] }>>;
  setAttachments: Setter<string[]>;
  setBusy: Setter<boolean>;
  setActivity: Setter<string>;
  setOpenSessionIds: Setter<string[]>;
  setClosedSessionIds: Setter<string[]>;
  setMessages: Setter<SessionMessage[]>;
  setNotice: Setter<string | undefined>;
  setError: Setter<string | undefined>;
  setPendingDeleteSessionId: Setter<string | undefined>;
  setPendingSnapshotId: Setter<string | undefined>;
  setPendingSnapshotAction: Setter<"undo" | "redo" | undefined>;
  setAuthProvider: Setter<string | undefined>;
  setSecretInput: Setter<string>;
  setModel: Setter<string | undefined>;
  setAgentName: Setter<string>;
  setAppConfig: Setter<Config>;
  setTheme: Setter<Theme>;
  setShowReasoning: Setter<boolean>;
  setExpanded: Setter<boolean>;
  setVerbosity: Setter<"low" | "medium" | "high">;
  setShowSidebar: Setter<boolean>;
  setShowScrollbar: Setter<boolean>;
  setGrouping: Setter<"auto" | "none">;
  setMarkdown: Setter<"source" | "rendered">;
  setImagePreview: Setter<boolean>;
  setTps: Setter<boolean>;
  openSessionsDialog(): void;
  openModelsDialog(): void;
  openProvidersDialog(): void;
  openAgentsDialog(): void;
  openThemesDialog(): void;
  openSettingsDialog(): void;
  openGitStatusDialog(): void;
  openToolsDialog(): void;
  openMcpDialog(): void;
  openUsageDialog(): void;
  openTimelineDialog(): void;
  openHelpDialog(): void;
  openPaletteDialog(): void;
  openDiffsDialog(): Promise<void> | void;
  openWorktreesDialog(): Promise<void> | void;
  openPromptEditor(): Promise<void> | void;
  requestSnapshotAction(action: "undo" | "redo"): void;
  exportSession(format: "markdown" | "json"): void;
  switchSession(id: string): void;
}

export function createDialogSelectionHandler(deps: DialogSelectionDependencies) {
  const {
    dialogs, session, agent, permission, route, busy,
    pendingDeleteSessionId, pendingSnapshotId, pendingSnapshotAction,
    setQueuedPrompts, setAttachments, setBusy, setActivity,
    setOpenSessionIds, setClosedSessionIds, setMessages,
    setNotice, setError, setPendingDeleteSessionId, setPendingSnapshotId,
    setPendingSnapshotAction, setAuthProvider, setSecretInput, setModel,
    setAgentName, setAppConfig, setTheme, setShowReasoning, setExpanded,
    setVerbosity, setShowSidebar, setShowScrollbar, setGrouping,
    setMarkdown, setImagePreview, setTps, theme, appConfig,
    openSessionsDialog, openModelsDialog, openProvidersDialog, openAgentsDialog,
    openThemesDialog, openSettingsDialog, openGitStatusDialog, openToolsDialog,
    openMcpDialog, openUsageDialog, openTimelineDialog, openHelpDialog,
    openDiffsDialog, openWorktreesDialog, openPromptEditor, requestSnapshotAction,
    exportSession, switchSession,
  } = deps;
  const props = deps.services;

  return (state: DialogState, item: DialogItem) => {(state: DialogState, item: DialogItem) => {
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
                setQueuedPrompts([]);
                setAttachments([]);
              }
              if (wasActive && busy()) {
                agent.cancel();
                permission.denyAll();
                setBusy(false);
                setActivity("");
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
          if (state.kind === "sessions") {
            switchSession(item.value);
          } else if (state.kind === "providers") {
            const provider = props.providers.info().find((entry) => entry.id === item.value);
            if (!provider) {
              setError("Provider not found: " + item.value);
            } else if (!provider.configured && !provider.local) {
              setAuthProvider(provider.id);
              setSecretInput("");
              dialogs.close();
              dialogs.open({ kind: "providerAuth", query: "", index: 0 }, []);
            } else {
              setError("Loading models from " + provider.name + "…");
              void props.providers.listModels(provider.id, { refresh: true }).then((models) => {
                setError(models.length ? undefined : "No models returned by " + provider.name + ".");
                dialogs.open({ kind: "models", query: "", index: 0 }, models.map((id) => ({
                  value: provider.id + "/" + id,
                  label: id,
                  hint: provider.name,
                })));
              }).catch((cause) => {
                setError(cause instanceof Error ? cause.message : String(cause));
              });
            }
          } else if (state.kind === "models") {
            try {
              props.providers.resolveModel(item.value);
              setModel(item.value);
              const id = session.activeSession?.id;
              if (id) props.store.updateSession(id, { model: item.value });
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause));
            }
          } else if (state.kind === "settings") {
            const setting = uiSettings().find((entry) => entry.id === item.value);
            if (setting) {
              const current = setting.id === "theme" ? theme().name : settingValue(appConfig() as unknown as Record<string, unknown>, setting);
              const index = setting.values.indexOf(current);
              const next = setting.values[(index + 1 + setting.values.length) % setting.values.length] ?? setting.defaultValue;
              try {
                const nextConfig = updateSetting(appConfig() as unknown as Record<string, unknown>, setting, next) as typeof props.config;
                if (setting.id === "theme") {
                  setTheme(getTheme(next));
                  writeSettings({ ...readSettings(), theme: next });
                } else if (setting.id === "animations") {
                  writeSettings(updateSetting(readSettings(), setting, next));
                } else {
                  writeGlobalConfig(updateSetting(readGlobalConfigFile(), setting, next));
                }
                setAppConfig(nextConfig);
                if (setting.id === "session.thinking") setShowReasoning(next === "show");
                if (setting.id === "session.tool_output") setExpanded(next === "full");
                if (setting.id === "session.verbosity") setVerbosity(next as "low" | "medium" | "high");
                if (setting.id === "session.sidebar") setShowSidebar(next !== "hide");
                if (setting.id === "session.scrollbar") setShowScrollbar(next === "on");
                if (setting.id === "session.grouping") setGrouping(next as "auto" | "none");
                if (setting.id === "session.markdown") setMarkdown(next as "source" | "rendered");
                if (setting.id === "session.image_preview") setImagePreview(next === "on");
                if (setting.id === "session.tps") setTps(next === "on");
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause));
              }
            }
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
        }
  };
}
