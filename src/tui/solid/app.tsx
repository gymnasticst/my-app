/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal, onCleanup, type JSX } from "solid-js";
import { join } from "node:path";
import { createComponent } from "@opentui/solid";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import { loadCommands } from "../../core/commands/loader.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../../core/config/loader.js";
import { appPaths } from "../../util/paths.js";
import { createCompletionController } from "./controllers/completion.js";
import { getPromptComposerHeight } from "./controllers/prompt-layout.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import { createSessionViewModel } from "./controllers/session-view.js";
import { createSessionFindController } from "./controllers/session-find-actions.js";
import { getVisibleCompletions } from "./controllers/completion-view.js";
import { createPromptHistoryController } from "../controllers/prompt-history.js";
import type { TuiRuntime } from "../runtime.js";
import { SolidTuiProvider } from "./provider.js";
import { recordTuiTestState } from "../test-state.js";
import { useAgent } from "./context/agent.js";
import { useRoute } from "./context/route.js";
import { useDialog } from "./context/dialog.js";
import { useSession } from "./context/session.js";
import { usePermission } from "./context/permission.js";
import { TuiStateProvider } from "./context/tui-state.js";
import { PromptComposer } from "./components/composer.js";
import { TuiAppShell } from "./components/app-shell.js";
import { createDialogSelectionHandler } from "./controllers/dialog-selection.js";
import { createSessionTabController } from "./controllers/session-tabs.js";
import { createTuiRunControls } from "./controllers/run-controls.js";
import { registerTuiKeyboard } from "./controllers/keyboard.js";
import { createPromptSubmitHandler } from "./controllers/prompt-submit.js";
import { createSlashCommandHandler } from "./controllers/slash-commands.js";
import { registerAgentRuntimeEvents } from "./controllers/runtime-events.js";
import { createTuiSettingsActions } from "./controllers/settings-actions.js";
import { createProviderCoreTuiProviderModelActions } from "./controllers/provider-model-actions.js";
import { rememberRecentModel } from "./controllers/model-preferences.js";
import { createTuiDialogActions } from "./controllers/dialog-actions.js";
import { createTuiState } from "./controllers/state.js";
import { createTuiSessionActions } from "./controllers/session-actions.js";
import { forkSessionAtMessage as createSessionFork } from "./controllers/session-fork.js";
import { searchableMessageText } from "./controllers/session-find.js";
import { createTuiPromptActions } from "./controllers/prompt-actions.js";
import { registerTuiSessionLifecycle } from "./controllers/session-lifecycle.js";
import type { TuiClipboardService } from "../clipboard.js";
import { ClipboardProvider, useClipboard } from "./context/clipboard.js";
import { parseArgs } from "../../cli/args.js";
import { upgradeCommand } from "../../cli/commands/maintenance.js";


export interface SolidTuiAppProps extends TuiRuntime {
  agentRuntime: AgentRuntime;
  permissionQueue: PermissionQueue;
  clipboard: TuiClipboardService;
}

export function SolidTuiApp(props: SolidTuiAppProps) {
  const initialRoute = props.initialSessionId
    ? { type: "session" as const, sessionId: props.initialSessionId }
    : { type: "home" as const };

  return createComponent(ClipboardProvider, {
    value: props.clipboard,
    get children() {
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
    },
  }) as unknown as JSX.Element;
}

function SolidTuiContent(props: SolidTuiAppProps) {
  const providerCore = props.agentRuntime.providerCore;
  if (!providerCore) throw new Error("Provider Core must be initialized before mounting the TUI.");
  const dimensions = useTerminalDimensions();
  const renderer = useRenderer();
  const clipboard = useClipboard();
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
  const previousCopySelection = renderer.console.onCopySelection;
  renderer.console.onCopySelection = async (text: string) => {
    if (!text) return;
    try {
      await clipboard.write(text);
      setNotice("Copied to clipboard");
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      renderer.clearSelection();
    }
  };
  onCleanup(() => {
    renderer.console.onCopySelection = previousCopySelection;
  });
  const [transcriptHeight, setTranscriptHeight] = createSignal(0);
  const fileCommands = loadCommands(props.directory);
  const completionController = createCompletionController(props.directory, fileCommands, [...props.agents.keys()]);
  const computeCompletion = completionController.compute;
  const promptHistory = createPromptHistoryController(50, join(appPaths().stateDir, "prompt-history.jsonl"));
  const historyEcho = { value: undefined as string | undefined };
  const [shellMode, setShellMode] = createSignal(false);

  const { clearQueuedPrompts, cancelRun } = createTuiRunControls({
    agent,
    permission,
    queuedPrompts,
    setQueuedPrompts,
    setMessages,
    setBusy,
    setActivity,
  });

  const sessionTabs = createSessionTabController({
    store: props.store,
    directory: props.directory,
    initialSessionId: props.initialSessionId,
    session,
    route,
    busy,
    cancelRun,
    clearQueuedPrompts,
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
    moveSessionTab,
    cycleSessionTab,
    reopenSessionTab,
  } = sessionTabs;

  const resetProviderAuth = () => {
    setSecretInput("");
    setAuthProvider(undefined);
    setError(undefined);
  };
  const cancelProviderAuth = () => {
    resetProviderAuth();
    dialogs.close();
  };

  const providerActionsOptions = {
    dialogs,
    store: props.store,
    session,
    setModel,
    setError,
    setAuthProvider,
    setSecretInput,
    onAuthCancel: resetProviderAuth,
    persistModel: (value: string) => writeGlobalConfig({ ...readGlobalConfigFile(), model: value }),
    recordRecentModel: rememberRecentModel,
  };
  const providerModelActions = createProviderCoreTuiProviderModelActions({
    ...providerActionsOptions,
    providerCore,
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
    dialogs,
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
  const { acceptCompletion, moveCompletion, openPromptEditor } = promptActions;

  const sessionActions = createTuiSessionActions({
    session,
    directory: props.directory,
    setError,
    setNotice,
  });
  const { exportSession } = sessionActions;

  const sessionView = createSessionViewModel({
    dimensions,
    routeType: () => route.data.type === "session" ? "session" : "home",
    permissionPending: () => Boolean(permission.pending),
    showSidebar,
    sidebarWidth,
    showScrollbar,
    messages,
    theme,
    expanded,
    showReasoning,
    streaming: busy,
    verbosity,
    grouping,
    markdown,
    imagePreview,
    tps,
  });
  const contentHeight = sessionView.contentHeight;
  const transcript = sessionView.transcript;
  const sessionFind = createSessionFindController({
    routeIsSession: () => route.data.type === "session",
    activeSessionId: () => session.activeSession?.id,
    messages,
    transcript,
    contentHeight,
    todoCount: () => todos().length,
    dialogs,
    setScrollOffset,
    setExpanded,
    setError,
    setNotice,
  });
  const { findQuery, openFindDialog, selectFindResult, navigateFindResult } = sessionFind;

  const openForkDialog = () => {
    const active = session.activeSession;
    if (!active) {
      setError("Open a session before forking it.");
      return;
    }
    const items = messages().map((message) => ({
      value: message.id,
      label: searchableMessageText(message).replace(/\s+/g, " ") || (message.role + " message"),
      hint: message.role + " · " + new Date(message.createdAt).toLocaleTimeString(),
    }));
    if (!items.length) {
      setError("There are no messages to fork from yet.");
      return;
    }
    dialogs.open({ kind: "sessionFork", query: "", index: 0, category: active.id }, items);
    setError(undefined);
  };

  const forkFromMessage = (messageId: string, sourceSessionId?: string) => {
    const active = session.activeSession;
    if (!active || (sourceSessionId && active.id !== sourceSessionId)) {
      setError("The active session changed. Reopen the fork dialog and try again.");
      return;
    }
    if (busy()) {
      setError("Wait for the current agent run to finish before forking this session.");
      return;
    }
    try {
      const result = createSessionFork(props.store, active.id, messageId);
      switchSession(result.session.id);
      setNotice("Forked " + result.copiedMessages + " message(s): " + result.session.title);
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };


  let runSlashCommand: (command: string) => void = () => undefined;

  const handleDialogSelection = createDialogSelectionHandler({
    onUpgrade: async () => {
      setNotice("Updating CodeAgent…");
      try {
        const result = await upgradeCommand(parseArgs(["upgrade"]));
        if (result === 0) setNotice("Update installed. Restart CodeAgent to use the new version.");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    services: {
      snapshots: props.snapshots,
      store: props.store,
      config: props.config,
      agents: props.agents,
    },
    dialogs,
    session,
    route,
    busy,
    pendingDeleteSessionId,
    pendingSnapshotId,
    pendingSnapshotAction,
    theme,
    appConfig,
    setAttachments,
    clearQueuedPrompts,
    cancelRun,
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
    selectFindResult,
    openForkDialog,
    forkFromMessage,
  });

  const submit = createPromptSubmitHandler({
    setInput,
    shellMode,
    setShellMode,
    setCompletion,
    promptHistory,
    // The handler is assigned below; defer lookup so submit uses the live dispatcher.
    runSlashCommand: (command) => runSlashCommand(command),
    busy,
    attachments,
    setAttachments,
    queuedPrompts,
    setQueuedPrompts,
    setNotice,
    model,
    setError,
    providerCore,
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
    providerCore,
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
    openForkDialog,
    requestSnapshotAction,
    exportSession,
    openHelpDialog,
    submit: (prompt) => { void submit(prompt); },
    destroyRenderer: () => renderer.destroy(),
  });

  const promptComposerHeight = () => getPromptComposerHeight(input(), dimensions().height);

  const visibleCompletions = createMemo(() => getVisibleCompletions(completion()));

  const PromptComposerSlot = (props: { width: number; placeholder?: string; onCompletionSelect?: (index: number) => void }) => (
    <PromptComposer
      width={props.width}
      height={promptComposerHeight()}
      borderColor={busy() || shellMode() ? theme().colors.accent : theme().colors.border}
      colors={theme().colors}
      value={input()}
      disabled={Boolean(dialogs.dialog)}
      placeholder={props.placeholder ?? (shellMode() ? "Run a shell command… (Esc to leave)" : undefined)}
      onChange={(value, cursorOffset) => {
        setInput(value);
        if (historyEcho.value === value) historyEcho.value = undefined;
        else {
          historyEcho.value = undefined;
          promptHistory.reset();
        }
        setCompletion(computeCompletion(value, cursorOffset ?? value.length));
      }}
      completionItems={visibleCompletions()}
      selectedCompletionIndex={completion()?.index ?? -1}
      onCompletionSelect={props.onCompletionSelect}
      onReady={setComposer}
      onSubmit={(value, displayValue, pasted) => void submit(value, undefined, undefined, displayValue, pasted)}
      onInterrupt={() => {
        recordTuiTestState("composer-interrupt", { busy: busy(), shell: shellMode() });
        if (shellMode()) setShellMode(false);
        else if (busy()) cancelRun();
        else {
          recordTuiTestState("renderer-destroy-request");
          renderer.destroy();
        }
      }}
      onClipboardPaste={(content) => {
        if (content.mime !== "image/png") {
          setError("Unsupported clipboard content type: " + content.mime);
          return;
        }
        setAttachments((items) => [...items, `data:${content.mime};base64,${content.data}`]);
      }}
      onPasteError={(error) => setError(error instanceof Error ? error.message : String(error))}
    />
  );

  const openTabs = createMemo(() => sessionTabs.openTabs());

  registerTuiKeyboard({
    selectionRenderer: renderer,
    clipboard,
    dialogs,
    shellMode,
    setShellMode,
    session,
    permission,
    setError,
    setNotice,
    composer,
    completion,
    acceptCompletion,
    moveCompletion,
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
    transcriptHeight,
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
    openFindDialog,
    openForkDialog,
    navigateFindResult,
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
    <TuiStateProvider value={state}>
      <TuiAppShell
      width={dimensions().width}
      height={dimensions().height}
      directory={props.directory}
      openTabs={openTabs}
      transcript={transcript}
      findQuery={findQuery()}
      shellMode={shellMode()}
      permissionRequest={() => permission.pending}
      homeComposer={PromptComposerSlot}
      homeShellMode={shellMode()}
      sessionComposer={PromptComposerSlot}
      contentHeight={contentHeight()}
      onScrollHeightChange={setTranscriptHeight}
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
      onCompletionSelect={(index) => acceptCompletion(index)}
      onDialogSelect={handleDialogSelection}
      onAuthCancel={cancelProviderAuth}
      onNewSession={createNewSession}
      onCloseSession={closeSessionTab}
      onMoveSession={moveSessionTab}
      onReopenSession={reopenSessionTab}
       providerCore={providerCore}
       config={props.agentRuntime.config}
       />
    </TuiStateProvider>
  );
}
