/** 
  const navigateFindResult = (direction: number) => {
    const current = findMatches();
    if (!current || current.messageIds.length === 0) {
      openFindDialog();
      return;
    }
    const index = nextFindMatchIndex(current.index, current.messageIds.length, direction);
    if (index === undefined) return;
    const messageId = current.messageIds[index];
    if (!messageId) return;
    const selectedMessage = messages().find((message) => message.id === messageId);
    if (selectedMessage && messageHasToolOutputMatch(selectedMessage, query)) setExpanded(true);
    const selectedMessage = messages().find((message) => message.id === messageId);
    if (selectedMessage && messageHasToolOutputMatch(selectedMessage, current.query)) setExpanded(true);
    const taskCount = todos().length;
    const transcriptHeight = Math.max(1, contentHeight() - 6 - (taskCount ? 3 : 2) - (taskCount ? Math.min(taskCount, 4) + 1 : 0));
    const offset = scrollOffsetForMessage(transcript(), messageId, transcriptHeight);
    if (offset === undefined) {
      setFindMatches(undefined);
      setFindQuery("");
      setError("A matching message is no longer in the current transcript.");
      return;
    }
    setFindMatches({ ...current, index });
    setScrollOffset(offset);
    setNotice("Match " + (index + 1) + "/" + current.messageIds.length);
  };
@jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, type JSX } from "solid-js";
import { createComponent } from "@opentui/solid";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import { loadCommands } from "../../core/commands/loader.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../../core/config/loader.js";
import { createCompletionController } from "./controllers/completion.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import { createSessionViewModel } from "./controllers/session-view.js";
import { scrollOffsetForMessage, searchableMessageText, nextFindMatchIndex, messageHasToolOutputMatch } from "./controllers/session-find.js";
import { getVisibleCompletions } from "./controllers/completion-view.js";
import { createPromptHistoryController } from "../controllers/prompt-history.js";
import type { TuiRuntime } from "../runtime.js";
import { SolidTuiProvider } from "./provider.js";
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
import { createTuiProviderModelActions } from "./controllers/provider-model-actions.js";
import { rememberRecentModel } from "./controllers/model-preferences.js";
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
    recordRecentModel: rememberRecentModel,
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

  const sessionView = createSessionViewModel({
    dimensions,
    routeType: () => route.data.type,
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
  const [findQuery, setFindQuery] = createSignal("");
  const [findMatches, setFindMatches] = createSignal<{ query: string; messageIds: string[]; index: number }>();
  createEffect(() => { session.activeSession?.id; setFindQuery(""); setFindMatches(undefined); });

  const openFindDialog = () => {
    setFindQuery("");
    setFindMatches(undefined);
    if (route.data.type !== "session") {
      setError("Message search is available inside a session.");
      return;
    }
    const items = messages().flatMap((message) => {
      const content = searchableMessageText(message);
      if (!content) return [];
      return [{
        value: message.id,
        label: content.replace(/\s+/g, " "),
        hint: message.role + " · " + new Date(message.createdAt).toLocaleTimeString(),
      }];
    });
    dialogs.open({ kind: "sessionFind", query: "", index: 0 }, items);
  };

  const selectFindResult = (messageId: string, query: string) => {
    const taskCount = todos().length;
    const transcriptHeight = Math.max(1, contentHeight() - 6 - (taskCount ? 3 : 2) - (taskCount ? Math.min(taskCount, 4) + 1 : 0));
    const offset = scrollOffsetForMessage(transcript(), messageId, transcriptHeight);
    if (offset === undefined) {
      setError("Message is no longer in the current transcript.");
      return;
    }
    setScrollOffset(offset);
    const normalized = query.trim().toLowerCase();
    setFindQuery(normalized);
    const messageIds = normalized
      ? messages().filter((message) => searchableMessageText(message).toLowerCase().includes(normalized)).map((message) => message.id)
      : [];
    const index = messageIds.indexOf(messageId);
    setFindMatches(index >= 0 ? { query: normalized, messageIds, index } : undefined);
    setError(undefined);
    setNotice("Moved to matching message.");
  };

  const navigateFindResult = (direction: number) => {
    const current = findMatches();
    if (!current || current.messageIds.length === 0) {
      openFindDialog();
      return;
    }
    const index = nextFindMatchIndex(current.index, current.messageIds.length, direction);
    if (index === undefined) return;
    const messageId = current.messageIds[index];
    if (!messageId) return;
    const taskCount = todos().length;
    const transcriptHeight = Math.max(1, contentHeight() - 6 - (taskCount ? 3 : 2) - (taskCount ? Math.min(taskCount, 4) + 1 : 0));
    const offset = scrollOffsetForMessage(transcript(), messageId, transcriptHeight);
    if (offset === undefined) {
      setFindMatches(undefined);
      setFindQuery("");
      setError("A matching message is no longer in the current transcript.");
      return;
    }
    setFindMatches({ ...current, index });
    setScrollOffset(offset);
    setNotice("Match " + (index + 1) + "/" + current.messageIds.length);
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

  const visibleCompletions = createMemo(() => getVisibleCompletions(completion()));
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
    openFindDialog,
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
      visibleCompletions={visibleCompletions}
      permissionRequest={() => permission.pending}
      homeComposer={PromptComposerSlot}
      sessionComposer={PromptComposerSlot}
      contentHeight={contentHeight()}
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
    </TuiStateProvider>
  );
}
