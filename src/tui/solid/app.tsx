/** @jsxImportSource @opentui/solid */
import { createMemo, type JSX } from "solid-js";
import { createComponent } from "@opentui/solid";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import { loadCommands } from "../../core/commands/loader.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../../core/config/loader.js";
import { createCompletionController } from "./controllers/completion.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import { buildTranscript } from "../viewport.js";
import { routeContentHeight, sessionFrameLayout, sessionSidebarFits } from "../layout.js";
import { createPromptHistoryController } from "../controllers/prompt-history.js";
import type { TuiRuntime } from "../runtime.js";
import { SolidTuiProvider } from "./provider.js";
import { useAgent } from "./context/agent.js";
import { useRoute } from "./context/route.js";
import { useDialog } from "./context/dialog.js";
import { useSession } from "./context/session.js";
import { usePermission } from "./context/permission.js";
import { PromptComposer } from "./components/composer.js";
import { TuiAppShell } from "./components/app-shell.js";
import { createDialogSelectionHandler } from "./controllers/dialog-selection.js";
import { createSessionTabController } from "./controllers/session-tabs.js";
import { registerTuiKeyboard } from "./controllers/keyboard.js";
import { createPromptSubmitHandler } from "./controllers/prompt-submit.js";
import { createSlashCommandHandler } from "./controllers/slash-commands.js";
import { registerAgentRuntimeEvents } from "./controllers/runtime-events.js";
import { createTuiSettingsActions } from "./controllers/settings-actions.js";
import { createTuiProviderModelActions } from "./controllers/provider-model-actions.js";
import { createTuiDialogActions } from "./controllers/dialog-actions.js";
import { createTuiState } from "./controllers/state.js";
import { createTuiSessionActions } from "./controllers/session-actions.js";
import { createTuiPromptActions } from "./controllers/prompt-actions.js";
import { registerTuiSessionLifecycle } from "./controllers/session-lifecycle.js";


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
  const state = createTuiState({
    config: props.config,
    initialTheme: props.initialTheme,
    initialModel: props.initialModel,
    initialAgent: props.initialAgent,
    messages: [...session.messages],
    todos: session.activeSession?.todo ?? [],
    initialGoal: session.activeSession ? props.store.getGoal(session.activeSession.id) : undefined,
  });
  const {
    theme, setTheme,
    input, setInput,
    attachments, setAttachments,
    queuedPrompts, setQueuedPrompts,
    appConfig, setAppConfig,
    showReasoning, setShowReasoning,
    expanded, setExpanded,
    verbosity, setVerbosity,
    showSidebar, setShowSidebar,
    sidebarWidth, setSidebarWidth,
    showScrollbar, setShowScrollbar,
    grouping, setGrouping,
    markdown, setMarkdown,
    imagePreview, setImagePreview,
    tps, setTps,
    model, setModel,
    agentName, setAgentName,
    busy, setBusy,
    activity, setActivity,
    error, setError,
    notice, setNotice,
    pendingSnapshotId, setPendingSnapshotId,
    pendingSnapshotAction, setPendingSnapshotAction,
    pendingDeleteSessionId, setPendingDeleteSessionId,
    authProvider, setAuthProvider,
    secretInput, setSecretInput,
    messages, setMessages,
    todos, setTodos,
    goal, setGoal,
    scrollOffset, setScrollOffset,
    composer, setComposer,
    completion, setCompletion,
  } = state;
  const fileCommands = loadCommands(props.directory);
  const completionController = createCompletionController(props.directory, fileCommands);
  const computeCompletion = completionController.compute;
  const promptHistory = createPromptHistoryController();
  const historyEcho = { value: undefined as string | undefined };

  const clearQueuedPrompts = () => {
    const ids = new Set(queuedPrompts().map((item) => item.id));
    setQueuedPrompts([]);
    if (ids.size) setMessages((current) => current.filter((message) => !ids.has(message.id)));
  };

  const cancelRun = () => {
    agent.cancel();
    permission.denyAll();
    setBusy(false);
    setActivity("");
    clearQueuedPrompts();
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

  const providerModelActions = createTuiProviderModelActions({
    dialogs,
    providers: props.providers,
    store: props.store,
    session,
    setModel,
    setError,
    setAuthProvider,
    setSecretInput,
    persistModel: (value) => writeGlobalConfig({ ...readGlobalConfigFile(), model: value }),
  });
  const { openProvidersDialog, openModelsDialog, applyModel } = providerModelActions;

  const settingsActions = createTuiSettingsActions({
    dialogs,
    agents: props.agents,
    store: props.store,
    session,
    theme,
    appConfig,
    setTheme,
    agentName,
    setAgentName,
    setError,
    setAppConfig,
    setShowReasoning,
    setExpanded,
    setVerbosity,
    setShowSidebar,
    setShowScrollbar,
    setGrouping,
    setMarkdown,
    setImagePreview,
    setTps,
  });
  const {
    openAgentsDialog,
    openThemesDialog,
    openSettingsDialog,
    applySetting,
    applyAgent,
    applyTheme,
    cycleAgent,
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

  registerTuiSessionLifecycle({
    updateCheck: props.updateCheck,
    route,
    session,
    openSessionIds,
    setOpenSessionIds,
    initialModel: props.initialModel,
    initialAgent: props.initialAgent,
    setMessages,
    setTodos,
    getGoal: (sessionId) => props.store.getGoal(sessionId),
    setGoal,
    setModel,
    setAgentName,
    setNotice,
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

  const promptActions = createTuiPromptActions({
    input,
    setInput,
    completion,
    setCompletion,
    composer,
    computeCompletion,
    setError,
    directory: props.directory,
    renderer,
  });
  const { acceptCompletion, openPromptEditor } = promptActions;

  const sessionActions = createTuiSessionActions({
    session,
    directory: props.directory,
    setError,
    setNotice,
  });
  const { exportSession } = sessionActions;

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
    setAgentName,
    setTheme,
    applySetting,
    selectProvider: providerModelActions.selectProvider,
    selectModel: providerModelActions.selectModel,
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
    agentRuntime: props.agentRuntime,
    setGoal,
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

  const PromptComposerSlot = (props: { width: number }) => (
    <PromptComposer
      width={props.width}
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

  const contentHeight = () => routeContentHeight(
    dimensions().height,
    route.data.type,
    Boolean(permission.pending),
  );
  const transcriptWidth = () => sessionFrameLayout(
    dimensions().width,
    showSidebar() && sessionSidebarFits(dimensions().width, sidebarWidth()),
    showScrollbar(),
    sidebarWidth(),
  ).contentWidth;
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
    setMessages,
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
    <TuiAppShell
      state={state}
      width={dimensions().width}
      height={dimensions().height}
      directory={props.directory}
      activeSession={session.activeSession}
      activeSessionId={session.activeSession?.id}
      sessions={sessions}
      openTabs={openTabs}
      transcript={transcript}
      visibleCompletions={visibleCompletions}
      permissionRequest={() => permission.pending}
      homeComposer={PromptComposerSlot}
      sessionComposer={PromptComposerSlot}
      contentHeight={contentHeight()}
      sidebarWidth={sidebarWidth()}
      onSidebarWidthChange={(width) => {
        try {
          const current = readGlobalConfigFile();
          const currentSession = current.session && typeof current.session === "object" && !Array.isArray(current.session)
            ? current.session
            : {};
          const next = { ...current, session: { ...currentSession, sidebar_width: width } };
          writeGlobalConfig(next);
          setAppConfig(next);
          setSidebarWidth(width);
          setError(undefined);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }}
      canReopen={closedSessionIds().length > 0}
      onSelectSession={switchSession}
      onSelectModel={openModelsDialog}
      onSelectAgent={openAgentsDialog}
      onCancel={cancelRun}
      onClearQueue={clearQueuedPrompts}
      onPermissionAnswer={(answer) => permission.answer(answer)}
      onCompletionSelect={(index) => acceptCompletion(1, index)}
      onDialogSelect={handleDialogSelection}
      onAuthCancel={() => {
        setSecretInput("");
        setAuthProvider(undefined);
        dialogs.close();
        setError(undefined);
      }}
      onNewSession={createNewSession}
      onCloseSession={closeSessionTab}
      onReopenSession={reopenSessionTab}
      providers={props.providers}
    />
  );
}
