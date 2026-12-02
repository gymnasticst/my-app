/** @jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, onCleanup, Show, untrack, type JSX } from "solid-js";
import { createComponent } from "@opentui/solid";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import type { TodoItem } from "../../core/session/model.js";
import { loadCommands } from "../../core/commands/loader.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sessionToJson, sessionToMarkdown } from "../../core/session/export.js";
import { openExternalEditor } from "../editor.js";
import { createCompletionController, type CompletionState } from "./controllers/completion.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import { buildTranscript } from "../viewport.js";
import { routeContentHeight } from "../layout.js";
import { getTheme } from "../themes.js";
import { settingValue, uiSettings } from "../settings.js";
import { createPromptHistoryController } from "../controllers/prompt-history.js";
import type { TuiRuntime } from "../runtime.js";
import { SolidTuiProvider } from "./provider.js";
import { useAgent } from "./context/agent.js";
import { useRoute } from "./context/route.js";
import { useDialog } from "./context/dialog.js";
import { useSession } from "./context/session.js";
import { usePermission } from "./context/permission.js";
import { PromptComposer, type PromptComposerHandle } from "./components/composer.js";
import { DialogHost } from "./components/dialog-host.js";
import { createDialogSelectionHandler } from "./controllers/dialog-selection.js";
import { createSessionTabController } from "./controllers/session-tabs.js";
import { registerTuiKeyboard } from "./controllers/keyboard.js";
import { createPromptSubmitHandler, type QueuedPrompt } from "./controllers/prompt-submit.js";
import { createSlashCommandHandler } from "./controllers/slash-commands.js";
import { registerAgentRuntimeEvents } from "./controllers/runtime-events.js";
import { createTuiSettingsActions } from "./controllers/settings-actions.js";
import { createTuiDialogActions } from "./controllers/dialog-actions.js";
import { PermissionPrompt } from "./components/permission-prompt.js";
import { ProviderAuthPrompt } from "./components/provider-auth-prompt.js";
import { TodoPanel } from "./components/todo-panel.js";
import { CompletionList } from "./components/completion-list.js";
import { QueueIndicator } from "./components/queue-indicator.js";
import { StatusBar } from "./components/status-bar.js";
import { SessionTabsBar } from "./components/session-tabs.js";
import { RouteHost } from "./components/route-host.js";


export interface SolidTuiAppProps extends TuiRuntime {
  agentRuntime: AgentRuntime;
  permissionQueue: PermissionQueue;
}

export function SolidTuiApp(props: SolidTuiAppProps) {
  const initialRoute = props.initialSessionId
    ? { type: "session" as const, sessionId: props.initialSessionId }
    : { type: "home" as const };

  return createComponent(SolidTuiProvider, {
    store: props.store,
    directory: props.directory,
    agentRuntime: props.agentRuntime,
    permissionQueue: props.permissionQueue,
    initialSessionId: props.initialSessionId,
    initialRoute,
    get children() {
      return createComponent(SolidTuiContent, props) as unknown as JSX.Element;
    },
  }) as unknown as JSX.Element;
}

function SolidTuiContent(props: SolidTuiAppProps) {
  const dimensions = useTerminalDimensions();
  const renderer = useRenderer();
  const route = useRoute();
  const session = useSession();
  const agent = useAgent();
  const permission = usePermission();
  const dialogs = useDialog();
  const [theme, setTheme] = createSignal(getTheme(props.initialTheme));
  const readSetting = (id: string) => {
    const setting = uiSettings().find((entry) => entry.id === id);
    return setting ? settingValue(props.config as unknown as Record<string, unknown>, setting) : "";
  };
  const [input, setInput] = createSignal("");
  const [attachments, setAttachments] = createSignal<string[]>([]);
  const [queuedPrompts, setQueuedPrompts] = createSignal<QueuedPrompt[]>([]);
  const [appConfig, setAppConfig] = createSignal(props.config);
  const [showReasoning, setShowReasoning] = createSignal(readSetting("session.thinking") !== "hide");
  const [expanded, setExpanded] = createSignal(readSetting("session.tool_output") === "full");
  const [verbosity, setVerbosity] = createSignal<"low" | "medium" | "high">((readSetting("session.verbosity") || "medium") as "low" | "medium" | "high");
  const [showSidebar, setShowSidebar] = createSignal(readSetting("session.sidebar") !== "hide");
  const [showScrollbar, setShowScrollbar] = createSignal(readSetting("session.scrollbar") === "on");
  const [grouping, setGrouping] = createSignal<"auto" | "none">((readSetting("session.grouping") || "auto") as "auto" | "none");
  const [markdown, setMarkdown] = createSignal<"source" | "rendered">((readSetting("session.markdown") || "rendered") as "source" | "rendered");
  const [imagePreview, setImagePreview] = createSignal(readSetting("session.image_preview") === "on");
  const [tps, setTps] = createSignal(readSetting("session.tps") !== "off");
  const [model, setModel] = createSignal(props.initialModel);
  const [agentName, setAgentName] = createSignal(props.initialAgent);
  const [busy, setBusy] = createSignal(false);
  const [activity, setActivity] = createSignal("");
  const [error, setError] = createSignal<string>();
  const [notice, setNotice] = createSignal<string>();
  const [pendingSnapshotId, setPendingSnapshotId] = createSignal<string>();
  const [pendingSnapshotAction, setPendingSnapshotAction] = createSignal<"undo" | "redo">();
  const [pendingDeleteSessionId, setPendingDeleteSessionId] = createSignal<string>();
  const [authProvider, setAuthProvider] = createSignal<string>();
  const [secretInput, setSecretInput] = createSignal("");
  const [messages, setMessages] = createSignal([...session.messages]);
  const [todos, setTodos] = createSignal<TodoItem[]>(session.activeSession?.todo ?? []);
  const [scrollOffset, setScrollOffset] = createSignal(0);
  const [composer, setComposer] = createSignal<PromptComposerHandle>();
  const [completion, setCompletion] = createSignal<CompletionState>();
  const fileCommands = loadCommands(props.directory);
  const completionController = createCompletionController(props.directory, fileCommands);
  const computeCompletion = completionController.compute;
  const promptHistory = createPromptHistoryController();
  const historyEcho = { value: undefined as string | undefined };

  const cancelRun = () => {
    agent.cancel();
    permission.denyAll();
    setBusy(false);
    setActivity("");
    setQueuedPrompts([]);
  };

  const sessionTabs = createSessionTabController({
    store: props.store,
    directory: props.directory,
    initialSessionId: props.initialSessionId,
    session,
    route,
    agent,
    permission,
    busy,
    setBusy,
    setActivity,
    setQueuedPrompts,
    setAttachments,
    setScrollOffset,
    setMessages,
    setInput,
    setError,
    agentName,
    model,
  });
  const {
    openSessionIds,
    setOpenSessionIds,
    closedSessionIds,
    setClosedSessionIds,
    switchSession,
    createNewSession,
    closeSessionTab,
    cycleSessionTab,
    reopenSessionTab,
  } = sessionTabs;

  const settingsActions = createTuiSettingsActions({
    dialogs,
    providers: props.providers,
    agents: props.agents,
    store: props.store,
    session,
    theme,
    appConfig,
    setTheme,
    setModel,
    setAgentName,
    setError,
  });
  const {
    openProvidersDialog,
    openModelsDialog,
    openAgentsDialog,
    openThemesDialog,
    openSettingsDialog,
    applyModel,
    applyAgent,
    applyTheme,
  } = settingsActions;

  const dialogActions = createTuiDialogActions({
    dialogs,
    session,
    snapshots: props.snapshots,
    agentRuntime: props.agentRuntime,
    config: props.config,
    directory: props.directory,
    git: props.git,
    appConfig,
    setNotice,
    setError,
    setPendingSnapshotId,
    setPendingSnapshotAction,
  });
  const {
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
  } = dialogActions;

  createEffect(() => {
    let cancelled = false;
    void props.updateCheck?.then((result) => {
      if (!cancelled && result?.updateAvailable) {
        setNotice("Update available: " + result.latestVersion + " (current " + result.currentVersion + "). Run the update command to install it.");
      }
    });
    onCleanup(() => {
      cancelled = true;
    });
  });

  createEffect(() => {
    const active = session.activeSession;
    setMessages(active ? [...session.messages] : []);
  });

  createEffect(() => {
    const current = route.data;
    if (current.type === "session" && session.activeSession?.id !== current.sessionId) {
      session.select(current.sessionId);
    }
  });

  createEffect(() => {
    const active = session.activeSession;
    if (!active) {
      setTodos([]);
      setModel(props.initialModel);
      setAgentName(props.initialAgent);
      return;
    }
    setTodos(active.todo ?? []);
    if (!untrack(openSessionIds).includes(active.id)) setOpenSessionIds((ids) => [...ids, active.id].slice(-10));
    if (active.model) setModel(active.model);
    if (active.agent) setAgentName(active.agent);
  });

  registerAgentRuntimeEvents({
    agent,
    session,
    route,
    completionController,
    setOpenSessionIds,
    setTodos,
    setActivity,
    setError,
    setBusy,
    setMessages,
  });

  const cycleAgent = (direction: number) => {
    const names = [...props.agents.values()]
      .filter((item) => item.mode !== "subagent" && !item.hidden)
      .map((item) => item.name);
    if (names.length < 2) return;
    const current = names.indexOf(agentName());
    const next = names[(current + direction + names.length) % names.length];
    if (!next) return;
    setAgentName(next);
    const id = session.activeSession?.id;
    if (id) props.store.updateSession(id, { agent: next });
  };

  const acceptCompletion = (direction = 1, forcedIndex?: number) => {
    const current = completion();
    const state = current ?? computeCompletion(input(), composer()?.getCursorOffset() ?? input().length);
    if (!state || !state.items.length) return;
    const index = forcedIndex ?? (current ? (state.index + direction + state.items.length) % state.items.length : 0);
    const item = state.items[index];
    if (!item) return;
    const value = input();
    const next = value.slice(0, state.start) + item + value.slice(state.end);
    const position = state.start + item.length;
    setCompletion({ ...state, index, end: position });
    setInput(next);
    composer()?.setText(next, position);
  };

  const exportSession = (format: "markdown" | "json") => {
    const active = session.activeSession;
    if (!active) {
      setError("Open a session before exporting it.");
      return;
    }
    try {
      const directory = join(props.directory, ".codeagent", "exports");
      mkdirSync(directory, { recursive: true });
      const safeId = active.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(-24) || "session";
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const extension = format === "json" ? "json" : "md";
      const path = join(directory, "session-" + safeId + "-" + stamp + "." + extension);
      const content = format === "json"
        ? sessionToJson(active, [...session.messages])
        : sessionToMarkdown(active, [...session.messages]);
      writeFileSync(path, content, { encoding: "utf8", flag: "wx" });
      setNotice("Session exported: " + path);
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const openPromptEditor = async () => {
    try {
      const value = await openExternalEditor({
        value: input(),
        cwd: props.directory,
        suspend: () => renderer.suspend(),
        resume: () => renderer.resume(),
      });
      setInput(value);
      composer()?.setText(value, value.length);
      setCompletion(computeCompletion(value, value.length));
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  let runSlashCommand: (command: string) => void = () => undefined;

  const handleDialogSelection = createDialogSelectionHandler({
    services: {
      snapshots: props.snapshots,
      providers: props.providers,
      store: props.store,
      config: props.config,
      agents: props.agents,
    },
    dialogs,
    session,
    agent,
    permission,
    route,
    busy,
    pendingDeleteSessionId,
    pendingSnapshotId,
    pendingSnapshotAction,
    theme,
    appConfig,
    setQueuedPrompts,
    setAttachments,
    setBusy,
    setActivity,
    setOpenSessionIds,
    setClosedSessionIds,
    setMessages,
    setNotice,
    setError,
    setPendingDeleteSessionId,
    setPendingSnapshotId,
    setPendingSnapshotAction,
    setAuthProvider,
    setSecretInput,
    setModel,
    setAgentName,
    setAppConfig,
    setTheme,
    setShowReasoning,
    setExpanded,
    setVerbosity,
    setShowSidebar,
    setShowScrollbar,
    setGrouping,
    setMarkdown,
    setImagePreview,
    setTps,
    openSessionsDialog,
    openModelsDialog,
    openProvidersDialog,
    openAgentsDialog,
    openThemesDialog,
    openSettingsDialog,
    openGitStatusDialog,
    openToolsDialog,
    openMcpDialog,
    openUsageDialog,
    openTimelineDialog,
    openHelpDialog,
    openDiffsDialog,
    openWorktreesDialog,
    openPromptEditor,
    requestSnapshotAction,
    exportSession,
    switchSession,
  });

  const submit = createPromptSubmitHandler({
    setInput,
    setCompletion,
    promptHistory,
    runSlashCommand,
    busy,
    attachments,
    setAttachments,
    queuedPrompts,
    setQueuedPrompts,
    setNotice,
    model,
    setError,
    providers: props.providers,
    session,
    route,
    openSessionIds,
    setOpenSessionIds,
    agentName,
    setScrollOffset,
    completionController,
    setBusy,
    setActivity,
    agent,
    setMessages,
  });
  runSlashCommand = createSlashCommandHandler({
    directory: props.directory,
    git: props.git,
    providers: props.providers,
    session,
    dialogs,
    fileCommands,
    agentName,
    model,
    attachments,
    setAttachments,
    setNotice,
    setError,
    setShowReasoning,
    setExpanded,
    setPendingDeleteSessionId,
    createNewSession,
    openSessionsDialog,
    applyModel,
    openModelsDialog,
    applyAgent,
    openAgentsDialog,
    applyTheme,
    openThemesDialog,
    openSettingsDialog,
    openProvidersDialog,
    openGitStatusDialog,
    openDiffsDialog,
    openWorktreesDialog,
    openMcpDialog,
    openToolsDialog,
    openUsageDialog,
    openPromptEditor,
    openTimelineDialog,
    requestSnapshotAction,
    exportSession,
    openHelpDialog,
    submit: (prompt) => { void submit(prompt); },
    destroyRenderer: () => renderer.destroy(),
  });

  const promptComposer = () => (
    <PromptComposer
      height={4}
      borderColor={busy() ? theme().colors.accent : theme().colors.border}
      colors={theme().colors}
      value={input()}
      disabled={Boolean(dialogs.dialog)}
      onChange={(value, cursorOffset) => {
        setInput(value);
        if (historyEcho.value === value) historyEcho.value = undefined;
        else {
          historyEcho.value = undefined;
          promptHistory.reset();
        }
        setCompletion(computeCompletion(value, cursorOffset ?? value.length));
      }}
      onReady={setComposer}
      onSubmit={(value) => void submit(value)}
      onInterrupt={cancelRun}
    />
  );

  const todoHeight = () => todos().length ? Math.min(todos().length, 4) + 1 : 0;
  const contentHeight = () => routeContentHeight(
    dimensions().height,
    route.data.type,
    Boolean(permission.pending),
    Boolean(dialogs.dialog),
    todoHeight(),
  );
  const transcriptWidth = () => Math.max(20, dimensions().width - (dimensions().width >= 100 ? 31 : 4));
  const transcript = createMemo(() => buildTranscript(messages(), {
    width: transcriptWidth(),
    theme: theme(),
    expanded: expanded(),
    showReasoning: showReasoning(),
    streaming: busy(),
    verbosity: verbosity(),
    grouping: grouping(),
    markdown: markdown(),
    imagePreview: imagePreview(),
    tps: tps(),
  }));
  const visibleCompletions = createMemo(() => {
    const state = completion();
    if (!state) return [];
    const limit = 5;
    const start = Math.min(Math.max(0, state.index - limit + 1), Math.max(0, state.items.length - limit));
    return state.items.slice(start, start + limit).map((item, offset) => ({ item, index: start + offset }));
  });
  const sessions = createMemo(() => session.sessions.map((item) => ({ id: item.id, title: item.title })));
  const openTabs = createMemo(() => sessionTabs.openTabs());

  registerTuiKeyboard({
    dialogs,
    providers: props.providers,
    session,
    permission,
    authProvider,
    secretInput,
    setAuthProvider,
    setSecretInput,
    setError,
    setNotice,
    composer,
    completion,
    acceptCompletion,
    appConfig,
    cancelRun,
    promptHistory,
    input,
    setInput,
    setCompletion,
    busy,
    attachments,
    setAttachments,
    queuedPrompts,
    setQueuedPrompts,
    setScrollOffset,
    transcript,
    contentHeight,
    setExpanded,
    setShowReasoning,
    destroyRenderer: () => renderer.destroy(),
    historyEcho,
    openPaletteDialog,
    openProvidersDialog,
    openPromptEditor,
    openSessionsDialog,
    openModelsDialog,
    openAgentsDialog,
    openThemesDialog,
    openSettingsDialog,
    openTimelineDialog,
    exportSession,
    requestSnapshotAction,
    createNewSession,
    reopenSessionTab,
    openTabs,
    switchSession,
    closeSessionTab,
    cycleSessionTab,
    cycleAgent,
  });

  return (
    <box flexDirection="column" height={dimensions().height} backgroundColor={theme().colors.bg}>
      <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text fg={theme().colors.accent} wrapMode="none">CodeAgent</text>
        <text fg={theme().colors.muted} wrapMode="none">{props.directory}</text>
      </box>
      <SessionTabsBar
        sessions={openTabs()}
        activeSessionId={route.data.type === "session" ? session.activeSession?.id : undefined}
        slots={Math.max(1, Math.floor((dimensions().width - 20) / 18))}
        colors={theme().colors}
        onSelect={switchSession}
        onClose={closeSessionTab}
        canReopen={closedSessionIds().length > 0}
        onReopen={reopenSessionTab}
        onNew={createNewSession}
      />
      <RouteHost
        height={contentHeight()}
        width={dimensions().width}
        directory={props.directory}
        colors={theme().colors}
        sessions={sessions()}
        currentSessionId={session.activeSession?.id}
        activeSession={session.activeSession}
        onSelectSession={switchSession}
        homeComposer={promptComposer}
        modelConfigured={Boolean(model())}
        showSidebar={showSidebar()}
        showScrollbar={showScrollbar()}
        lines={transcript()}
        scrollOffset={scrollOffset()}
        onScrollOffsetChange={setScrollOffset}
      />
      <TodoPanel items={todos()} colors={theme().colors} />
      <Show when={error()}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={theme().colors.error} wrapMode="none" truncate>{error()}</text>
        </box>
      </Show>
      <Show when={notice()}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={theme().colors.success} wrapMode="none" truncate>{notice()}</text>
        </box>
      </Show>
      <PermissionPrompt request={() => permission.pending} colors={theme().colors} onAnswer={(answer) => permission.answer(answer)} />
      <ProviderAuthPrompt active={dialogs.dialog?.kind === "providerAuth"} provider={authProvider()} secretLength={secretInput().length} colors={theme().colors} />
      <DialogHost
        colors={theme().colors}
        height={10}
        onSelect={handleDialogSelection}
      />
      <Show when={attachments().length > 0}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={theme().colors.dim} wrapMode="none" truncate>Attachments: {attachments().join(", ")}</text>
        </box>
      </Show>
      <QueueIndicator count={queuedPrompts().length} colors={theme().colors} onClear={() => setQueuedPrompts([])} />
      <CompletionList
        items={visibleCompletions()}
        selectedIndex={completion()?.index ?? -1}
        colors={theme().colors}
        onSelect={(index) => acceptCompletion(1, index)}
      />
      <Show when={route.data.type === "session"}>{promptComposer()}</Show>
      <box height={1} paddingLeft={1} paddingRight={1}>
        <StatusBar busy={busy()} activity={activity()} agent={agentName()} model={model()} colors={theme().colors} onCancel={cancelRun} />
      </box>
    </box>
  );
}
