/** @jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, onCleanup, Show, Switch, Match, For, untrack } from "solid-js";
import { useKeyboard, usePaste, useRenderer, useTerminalDimensions } from "@opentui/solid";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import type { TodoItem } from "../../core/session/model.js";
import { loadCommands, renderCommand } from "../../core/commands/loader.js";
import { loadImage } from "../../core/attachments.js";
import { removeCredential, saveCredential } from "../../core/auth/store.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sessionToJson, sessionToMarkdown } from "../../core/session/export.js";
import { summarizeMessages } from "../../core/usage/stats.js";
import { formatUsd } from "../../core/usage/pricing.js";
import { INIT_PROMPT } from "../../cli/commands/init.js";
import { openExternalEditor } from "../editor.js";
import { gitDiffStat, listWorktrees } from "../../util/git.js";
import { walkFiles } from "../../core/tools/path-utils.js";
import { readGlobalConfigFile, readSettings, writeGlobalConfig, writeSettings } from "../../core/config/loader.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import type { DialogItem, DialogState } from "../controllers/dialog-store.js";
import { applyAgentEvent } from "../events.js";
import { buildTranscript, sliceTranscript } from "../viewport.js";
import { getTheme, THEMES } from "../themes.js";
import { settingLabel, settingValue, uiSettings, updateSetting } from "../settings.js";
import { keybindLabel, keybindLeaderMatches, keybindMatches, type KeybindConfig, type KeyModifiers } from "../keybind.js";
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
import { SessionTabsBar } from "./components/session-tabs.js";
import { HomeScreen } from "./routes/home.js";
import { SessionScreen } from "./routes/session.js";

interface QueuedPrompt { prompt: string; images: string[]; }

interface CompletionState {
  start: number;
  end: number;
  items: string[];
  index: number;
  kind: "file" | "command";
}

const SLASH_COMMANDS = [
  "/new", "/clear", "/sessions", "/resume", "/model", "/models", "/agent",
  "/theme", "/themes", "/settings", "/providers", "/connect", "/mcp", "/tools", "/status", "/git", "/diffs", "/worktrees",
  "/init", "/reasoning", "/thinking", "/expand", "/details", "/image",
  "/timeline", "/undo", "/redo", "/usage", "/stats", "/editor", "/rename", "/delete", "/export", "/disconnect", "/commands", "/help", "/quit", "/exit",
];

export interface SolidTuiAppProps extends TuiRuntime {
  agentRuntime: AgentRuntime;
  permissionQueue: PermissionQueue;
}

export function SolidTuiApp(props: SolidTuiAppProps) {
  const initialRoute = props.initialSessionId
    ? { type: "session" as const, sessionId: props.initialSessionId }
    : { type: "home" as const };

  return (
    <SolidTuiProvider
      store={props.store}
      directory={props.directory}
      agentRuntime={props.agentRuntime}
      permissionQueue={props.permissionQueue}
      initialSessionId={props.initialSessionId}
      initialRoute={initialRoute}
    >
      <SolidTuiContent {...props} />
    </SolidTuiProvider>
  );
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
  const [openSessionIds, setOpenSessionIds] = createSignal<string[]>(props.initialSessionId ? [props.initialSessionId] : []);
  const [closedSessionIds, setClosedSessionIds] = createSignal<string[]>([]);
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
  let fileCache: ReturnType<typeof walkFiles> | undefined;
  const promptHistory = createPromptHistoryController();
  let expectedHistoryValue: string | undefined;

  let leaderPending = false;
  let leaderTimer: ReturnType<typeof setTimeout> | undefined;
  const clearLeader = () => {
    leaderPending = false;
    if (leaderTimer) clearTimeout(leaderTimer);
    leaderTimer = undefined;
  };
  onCleanup(clearLeader);

  const cancelRun = () => {
    agent.cancel();
    permission.denyAll();
    setBusy(false);
    setActivity("");
    setQueuedPrompts([]);
  };

  const openSessionsDialog = () => dialogs.open({ kind: "sessions", query: "", index: 0 }, session.sessions.map((item) => ({
    value: item.id,
    label: item.title,
    hint: item.model ?? "no model",
  })));
  const openProvidersDialog = () => dialogs.open({ kind: "providers", query: "", index: 0 }, props.providers.info().map((item) => ({
    value: item.id,
    label: item.name,
    hint: item.local ? "local" : item.configured ? String(item.models.length) + " models · connected" : "API key not configured",
  })));
  const openModelsDialog = () => dialogs.open({ kind: "models", query: "", index: 0 }, props.providers.configuredModels().map((item) => ({
    value: item.ref,
    label: item.name,
    hint: item.provider,
  })));
  const openAgentsDialog = () => dialogs.open({ kind: "agents", query: "", index: 0 }, [...props.agents.values()]
    .filter((item) => item.mode !== "subagent" && !item.hidden)
    .map((item) => ({ value: item.name, label: item.name, hint: item.description })));
  const openThemesDialog = () => dialogs.open({ kind: "theme", query: "", index: 0 }, THEMES.map((item) => ({
    value: item.name,
    label: item.label,
    hint: item.name,
  })));
  const openSettingsDialog = () => {
    const supported = new Set([
      "session.thinking", "session.tool_output", "session.verbosity", "session.sidebar",
      "session.scrollbar", "session.grouping", "session.image_preview", "session.tps", "session.markdown",
    ]);
    const items = uiSettings()
      .filter((setting) => setting.id === "theme" || supported.has(setting.id))
      .map((setting) => {
        const value = setting.id === "theme" ? theme().name : settingValue(appConfig() as unknown as Record<string, unknown>, setting);
        return { value: setting.id, label: setting.title, hint: setting.category + " · " + settingLabel(setting, value) };
      });
    dialogs.open({ kind: "settings", query: "", index: 0 }, items);
  };
  const openGitStatusDialog = () => {
    if (!props.git.isRepo) {
      setNotice("This directory is not a Git repository.");
      return;
    }
    dialogs.open({ kind: "git", query: "", index: 0 }, [
      { value: "branch", label: "Branch: " + (props.git.branch ?? "detached"), hint: props.git.status ?? "clean" },
      ...(props.git.changedFiles ?? []).map((file) => ({ value: file, label: file, hint: "Changed file" })),
      ...(props.git.recentCommits ?? []).map((commit, index) => ({ value: "commit-" + index, label: commit, hint: "Recent commit" })),
    ]);
  };

  const openWorktreesDialog = async () => {
    if (!props.git.isRepo) {
      setError("This directory is not a Git repository.");
      return;
    }
    const worktrees = await listWorktrees(props.git.root ?? props.directory);
    if (!worktrees.length) {
      setNotice("No Git worktrees found.");
      return;
    }
    dialogs.open({ kind: "worktrees", query: "", index: 0 }, worktrees.map((worktree) => ({
      value: worktree.path,
      label: worktree.branch ?? "detached",
      hint: worktree.path + (worktree.head ? " · " + worktree.head.slice(0, 8) : ""),
    })));
  };

  const openDiffsDialog = async () => {
    if (!props.git.isRepo) {
      setError("This directory is not a Git repository.");
      return;
    }
    const diff = await gitDiffStat(props.directory);
    if (!diff) {
      setNotice("No unstaged changes.");
      return;
    }
    dialogs.open({ kind: "diffs", query: "", index: 0 }, diff.split(/\r?\n/).map((line, index) => ({
      value: String(index),
      label: line,
      hint: "Working tree diff",
    })));
  };

  const openToolsDialog = () => {
    const tools = props.agentRuntime.listToolDescriptions();
    dialogs.open({ kind: "tools", query: "", index: 0 }, tools.map((tool) => ({
      value: tool.name,
      label: tool.name,
      hint: tool.description,
    })));
  };

  const openMcpDialog = () => {
    const statuses = props.agentRuntime.mcpServerStatuses();
    if (!statuses.length) {
      setNotice("No MCP servers configured.");
      return;
    }
    dialogs.open({ kind: "mcp", query: "", index: 0 }, statuses.map((server) => ({
      value: server.name,
      label: server.name + " · " + server.kind,
      hint: server.error
        ? "error: " + server.error
        : server.tools + " tools connected" + (server.url ? " · " + server.url : server.command ? " · " + server.command.join(" ") : ""),
    })));
  };

  const openUsageDialog = () => {
    const summary = summarizeMessages([...session.messages], props.config.pricing);
    if (!summary.byModel.length) {
      setNotice("No token usage recorded in this session yet.");
      return;
    }
    const totalTokens = summary.input + summary.output;
    dialogs.open({ kind: "usage", query: "", index: 0 }, [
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
    const sessionId = session.activeSession?.id;
    if (!sessionId) {
      setError("Open a session before viewing its timeline.");
      return;
    }
    const snapshots = props.snapshots.list(sessionId);
    if (!snapshots.length) {
      setError("No file checkpoints in this session yet.");
      return;
    }
    dialogs.open({ kind: "timeline", query: "", index: 0 }, snapshots.map((snapshot) => ({
      value: snapshot.id,
      label: snapshot.id.slice(-8) + " · " + snapshot.files.length + " file(s)",
      hint: snapshot.state + " · " + new Date(snapshot.createdAt).toLocaleString(),
    })));
  };

  const requestSnapshotAction = (action: "undo" | "redo") => {
    const sessionId = session.activeSession?.id;
    if (!sessionId) {
      setError("Open a session before using " + action + ".");
      return;
    }
    const snapshot = action === "undo" ? props.snapshots.lastActive(sessionId) : props.snapshots.lastUndone(sessionId);
    if (!snapshot) {
      setError(action === "undo" ? "Nothing to undo in this session." : "Nothing to redo in this session.");
      return;
    }
    setPendingSnapshotId(snapshot.id);
    setPendingSnapshotAction(action);
    dialogs.open({ kind: "timelineActions", query: "", index: 0 }, [
      { value: "confirm", label: action === "undo" ? "Confirm undo" : "Confirm redo", hint: snapshot.files.length + " file(s) will be restored" },
      { value: "cancel", label: "Cancel" },
    ]);
  };

  const openHelpDialog = () => {
    const bindings = appConfig().keybinds as KeybindConfig | undefined;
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
      ["Undo checkpoint", "session.undo"],
      ["Redo checkpoint", "session.redo"],
      ["Next tab", "session.tab.next"],
      ["Previous tab", "session.tab.previous"],
      ["Close tab", "session.tab.close"],
      ["Reopen closed tab", "session.tab.reopen"],
      ["Interrupt agent", "session.interrupt"],
      ["Scroll up", "session.page.up"],
      ["Scroll down", "session.page.down"],
    ];
    dialogs.open({ kind: "help", query: "", index: 0 }, actions.map(([label, id]) => ({
      value: id,
      label,
      hint: keybindLabel(bindings, id),
    })));
  };

  const openPaletteDialog = () => dialogs.open({ kind: "palette", query: "", index: 0 }, [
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
    { value: "usage", label: "Usage", hint: "Token counts and estimated model cost" },
    { value: "undo", label: "Undo", hint: "Restore the latest file checkpoint" },
    { value: "redo", label: "Redo", hint: "Re-apply an undone checkpoint" },
    { value: "export", label: "Export session", hint: "Write Markdown or JSON to .codeagent/exports" },
    { value: "help", label: "Keyboard shortcuts", hint: "Show keybindings" },
  ]);

  const computeCompletion = (value: string, cursor: number): CompletionState | undefined => {
    const before = value.slice(0, cursor);
    const mention = /(^|\s)(@[^\s]*)$/.exec(before);
    if (mention) {
      const token = mention[2] ?? "";
      const query = token.slice(1).toLowerCase();
      try {
        fileCache ??= walkFiles(props.directory, { maxFiles: 3000 });
      } catch {
        fileCache = [];
      }
      const items = (fileCache ?? [])
        .map((file) => "@" + file.relative)
        .filter((entry) => entry.toLowerCase().includes(query))
        .slice(0, 60);
      if (items.length) return { start: cursor - token.length, end: cursor, items, index: 0, kind: "file" };
    }
    const imageArgument = /^\/image\s+([^\s]*)$/.exec(before);
    if (imageArgument) {
      const token = imageArgument[1] ?? "";
      const query = token.toLowerCase();
      try {
        fileCache ??= walkFiles(props.directory, { maxFiles: 3000 });
      } catch {
        fileCache = [];
      }
      const items = (fileCache ?? [])
        .map((file) => file.relative)
        .filter((path) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(path) && path.toLowerCase().includes(query))
        .slice(0, 60);
      if (items.length) return { start: cursor - token.length, end: cursor, items, index: 0, kind: "file" };
    }
    if (value.startsWith("/") && !before.includes(" ")) {
      const all = [
        ...SLASH_COMMANDS.map((name) => ({ name })),
        ...fileCommands.map((command) => ({ name: "/" + command.name })),
      ];
      const items = [...new Set(all.filter((command) => command.name.startsWith(before)).map((command) => command.name))];
      if (items.length) return { start: 0, end: before.length, items, index: 0, kind: "command" };
    }
    return undefined;
  };

  usePaste((event) => {
    if (dialogs.dialog?.kind !== "providerAuth") return;
    const pasted = stripAnsiSequences(decodePasteBytes(event.bytes)).replace(/[\r\n]/g, "");
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    setSecretInput((value) => value + pasted);
  });

  useKeyboard((key) => {
    if (dialogs.dialog?.kind === "providerAuth") {
      key.preventDefault();
      key.stopPropagation();
      if (key.name === "escape") {
        setSecretInput("");
        setAuthProvider(undefined);
        dialogs.close();
        return;
      }
      if (key.name === "backspace") {
        setSecretInput((value) => value.slice(0, -1));
        return;
      }
      if (key.name === "return") {
        const provider = authProvider();
        const secret = secretInput();
        if (!provider || !secret.trim()) {
          setError("API key cannot be empty.");
          return;
        }
        try {
          saveCredential(provider, secret);
          props.providers.refresh(provider);
          setSecretInput("");
          setAuthProvider(undefined);
          dialogs.close();
          setError(undefined);
          setNotice("Credential saved for " + provider + ". Loading models…");
          void props.providers.listModels(provider, { refresh: true }).then((models) => {
            if (models.length) {
              setNotice(undefined);
              dialogs.open({ kind: "models", query: "", index: 0 }, models.map((id) => ({
                value: provider + "/" + id,
                label: id,
                hint: provider,
              })));
            } else {
              setError("No models returned by " + provider + ".");
            }
          }).catch((cause) => {
            setError(cause instanceof Error ? cause.message : String(cause));
          });
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        return;
      }
      if (!key.ctrl && !key.meta && !key.super && !key.hyper && !key.option) {
        const character = key.sequence.length === 1 ? key.sequence : key.name === "space" ? " " : key.name.length === 1 ? key.name : "";
        if (character && character >= " ") setSecretInput((value) => value + character);
      }
      return;
    }
    if (dialogs.dialog) return;
    if (composer()?.isFocused() && key.name === "tab" && completion()) {
      key.preventDefault();
      key.stopPropagation();
      acceptCompletion(key.shift ? -1 : 1);
      return;
    }
    const typed = key.name;
    const modifiers: KeyModifiers = {
      ctrl: key.ctrl,
      shift: key.shift,
      alt: key.option,
      meta: key.meta,
      super: key.super,
      hyper: key.hyper,
      return: key.name === "return",
      escape: key.name === "escape",
      tab: key.name === "tab",
      backspace: key.name === "backspace",
      delete: key.name === "delete",
      upArrow: key.name === "up",
      downArrow: key.name === "down",
      leftArrow: key.name === "left",
      rightArrow: key.name === "right",
      pageUp: key.name === "pageup",
      pageDown: key.name === "pagedown",
      home: key.name === "home",
      end: key.name === "end",
    };
    const bindings = appConfig().keybinds as KeybindConfig | undefined;
    const wasLeaderPending = leaderPending;

    if (!wasLeaderPending && keybindLeaderMatches(bindings, typed, modifiers)) {
      leaderPending = true;
      if (leaderTimer) clearTimeout(leaderTimer);
      const timeoutSetting = uiSettings().find((setting) => setting.id === "leader.timeout");
      const timeout = timeoutSetting
        ? Number(settingValue(appConfig() as unknown as Record<string, unknown>, timeoutSetting))
        : 1000;
      leaderTimer = setTimeout(clearLeader, Number.isFinite(timeout) && timeout > 0 ? timeout : 1000);
      key.preventDefault();
      key.stopPropagation();
      return;
    }

    if (wasLeaderPending) clearLeader();
    const matches = (id: string) => keybindMatches(bindings, id, typed, modifiers, wasLeaderPending);
    const leaderActions = [
      "command.palette.show", "provider.list", "editor.open", "open.menu", "session.new", "session.list", "prompt.queue",
      "model.list", "agent.list", "theme.switch", "settings.open", "session.timeline", "session.export", "session.undo", "session.redo", "session.tab.close",
      "session.tab.next", "session.tab.previous", "session.tab.reopen", "session.page.up",
      "session.page.down", "session.interrupt",
    ];
    if (wasLeaderPending && !leaderActions.some(matches)) {
      key.preventDefault();
      key.stopPropagation();
      return;
    }

    if (composer()?.isFocused() && matches("agent.cycle")) {
      key.preventDefault();
      key.stopPropagation();
      cycleAgent(1);
      return;
    }
    if (composer()?.isFocused() && matches("agent.cycle.reverse")) {
      key.preventDefault();
      key.stopPropagation();
      cycleAgent(-1);
      return;
    }
    if (!composer()?.isFocused() && matches("session.page.up")) {
      key.preventDefault();
      key.stopPropagation();
      setScrollOffset((offset) => Math.min(Math.max(0, transcript().length - contentHeight()), offset + Math.max(1, contentHeight() - 2)));
      return;
    }
    if (!composer()?.isFocused() && matches("session.page.down")) {
      key.preventDefault();
      key.stopPropagation();
      setScrollOffset((offset) => Math.max(0, offset - Math.max(1, contentHeight() - 2)));
      return;
    }
    if (permission.pending) {
      const answer = typed.toLowerCase() === "a" ? "allow" : typed.toLowerCase() === "y" ? "always" : typed.toLowerCase() === "d" ? "deny" : undefined;
      if (answer) {
        key.preventDefault();
        key.stopPropagation();
        permission.answer(answer);
        return;
      }
    }
    if (composer()?.isFocused() && matches("prompt.history.previous")) {
      const previous = promptHistory.step(-1, input());
      if (previous !== undefined) {
        expectedHistoryValue = previous;
        setInput(previous);
        key.preventDefault();
        key.stopPropagation();
      }
      return;
    }
    if (composer()?.isFocused() && matches("prompt.history.next")) {
      const next = promptHistory.step(1, input());
      if (next !== undefined) {
        expectedHistoryValue = next;
        setInput(next);
        key.preventDefault();
        key.stopPropagation();
      }
      return;
    }
    if (busy() && matches("session.interrupt")) {
      key.preventDefault();
      key.stopPropagation();
      cancelRun();
      return;
    }
    if (matches("app.exit")) {
      key.preventDefault();
      key.stopPropagation();
      if (busy()) {
        cancelRun();
      } else if (typed !== "d" || !composer()?.getText()) {
        renderer.destroy();
      }
      return;
    }
    if (matches("command.palette.show")) {
      key.preventDefault();
      key.stopPropagation();
      openPaletteDialog();
      return;
    }
    if (matches("provider.list")) {
      key.preventDefault();
      key.stopPropagation();
      openProvidersDialog();
      return;
    }
    if (matches("editor.open")) {
      key.preventDefault();
      key.stopPropagation();
      void openPromptEditor();
      return;
    }
    if (matches("open.menu") || matches("session.list")) {
      key.preventDefault();
      key.stopPropagation();
      openSessionsDialog();
      return;
    }
    if (matches("model.list")) {
      key.preventDefault();
      key.stopPropagation();
      openModelsDialog();
      return;
    }
    if (matches("agent.list")) {
      key.preventDefault();
      key.stopPropagation();
      openAgentsDialog();
      return;
    }
    if (matches("theme.switch")) {
      key.preventDefault();
      key.stopPropagation();
      openThemesDialog();
      return;
    }
    if (composer()?.isFocused() && matches("prompt.queue")) {
      key.preventDefault();
      key.stopPropagation();
      const queued = input().trim();
      if (queued) {
        const images = attachments();
        setAttachments([]);
        setQueuedPrompts((items) => [...items, { prompt: queued, images }]);
        promptHistory.add(queued);
        setInput("");
        setCompletion(undefined);
        setNotice("Prompt queued (" + (queuedPrompts().length + 1) + ").");
      }
      return;
    }
    if (matches("session.toggle.tool_output")) {
      key.preventDefault();
      key.stopPropagation();
      setExpanded((value) => !value);
      return;
    }
    if (matches("session.toggle.reasoning")) {
      key.preventDefault();
      key.stopPropagation();
      setShowReasoning((value) => !value);
      return;
    }
    if (matches("settings.open")) {
      key.preventDefault();
      key.stopPropagation();
      openSettingsDialog();
      return;
    }
    if (matches("session.timeline")) {
      key.preventDefault();
      key.stopPropagation();
      openTimelineDialog();
      return;
    }
    if (matches("session.export")) {
      key.preventDefault();
      key.stopPropagation();
      exportSession("markdown");
      return;
    }
    if (matches("session.undo")) {
      key.preventDefault();
      key.stopPropagation();
      requestSnapshotAction("undo");
      return;
    }
    if (matches("session.redo")) {
      key.preventDefault();
      key.stopPropagation();
      requestSnapshotAction("redo");
      return;
    }
    if (matches("session.new")) {
      key.preventDefault();
      key.stopPropagation();
      createNewSession();
      return;
    }
    if (matches("session.tab.reopen")) {
      key.preventDefault();
      key.stopPropagation();
      reopenSessionTab();
      return;
    }
    if (matches("session.tab.close")) {
      key.preventDefault();
      key.stopPropagation();
      const active = session.activeSession?.id;
      if (active) closeSessionTab(active);
      return;
    }
    if (matches("session.tab.next") || matches("session.tab.previous")) {
      key.preventDefault();
      key.stopPropagation();
      cycleSessionTab(matches("session.tab.next") ? 1 : -1);
      return;
    }
    if (!composer()?.isFocused() && key.ctrl && key.name === "home") {
      key.preventDefault();
      setScrollOffset(Math.max(0, transcript().length - contentHeight()));
      return;
    }
    if (!composer()?.isFocused() && key.ctrl && key.name === "end") {
      key.preventDefault();
      setScrollOffset(0);
    }
  });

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
    if (!untrack(openSessionIds).includes(active.id)) setOpenSessionIds((ids) => [...ids, active.id].slice(-9));
    if (active.model) setModel(active.model);
    if (active.agent) setAgentName(active.agent);
  });

  const unsubscribe = agent.subscribe((event) => {
    if (event.type === "session.created") {
      session.refresh();
      session.select(event.sessionId);
      setOpenSessionIds((ids) => ids.includes(event.sessionId) ? ids : [...ids, event.sessionId].slice(-9));
      route.navigate({ type: "session", sessionId: event.sessionId });
      return;
    }
    if (event.type === "session.updated") {
      session.refresh();
      return;
    }
    if (event.type === "todo.updated") {
      if (event.sessionId === session.activeSession?.id) setTodos(event.todo);
      return;
    }
    if (event.type === "message.started") {
      if (event.sessionId === session.activeSession?.id) setActivity("Thinking…");
    }
    if (event.type === "tool.started") {
      if (event.sessionId === session.activeSession?.id) setActivity("Running " + (event.part.title ?? event.part.name) + "…");
    } else if (event.type === "tool.updated") {
      if (event.sessionId === session.activeSession?.id) {
        setActivity(event.part.status === "completed" ? "Processing results…" : "Running " + (event.part.title ?? event.part.name) + "…");
      }
    } else if (event.type === "text.delta") {
      if (event.sessionId === session.activeSession?.id) setActivity("Generating response…");
    } else if (event.type === "message.completed") {
      if (event.sessionId === session.activeSession?.id) setActivity("Finalizing…");
    }
    if (event.type === "error") {
      if (event.sessionId === session.activeSession?.id) setError(event.error);
      return;
    }
    if (event.type === "idle") {
      if (event.sessionId === session.activeSession?.id) {
        setBusy(false);
        setActivity("");
      }
      return;
    }
    if (!("sessionId" in event) || event.sessionId !== session.activeSession?.id) return;
    setMessages((current) => applyAgentEvent(current, event));
    if (event.type === "message.completed") {
      session.refresh();
      setMessages([...session.messages]);
    }
  });
  onCleanup(unsubscribe);

  const switchSession = (id: string) => {
    if (id === session.activeSession?.id) {
      setOpenSessionIds((ids) => ids.includes(id) ? ids : [...ids, id].slice(-9));
      route.navigate({ type: "session", sessionId: id });
      return;
    }
    if (busy()) {
      agent.cancel();
      permission.denyAll();
      setBusy(false);
      setActivity("");
    }
    setQueuedPrompts([]);
    setAttachments([]);
    setScrollOffset(0);
    setOpenSessionIds((ids) => ids.includes(id) ? ids : [...ids, id].slice(-9));
    route.navigate({ type: "session", sessionId: id });
  };

  const createNewSession = () => {
    setQueuedPrompts([]);
    setAttachments([]);
    setScrollOffset(0);
    if (busy()) {
      agent.cancel();
      permission.denyAll();
      setBusy(false);
      setActivity("");
    }
    const created = session.create({ agent: agentName(), model: model() });
    setOpenSessionIds((ids) => [...ids.filter((id) => id !== created.id), created.id].slice(-9));
    route.navigate({ type: "session", sessionId: created.id });
    setMessages([]);
    setInput("");
    setError(undefined);
  };

  const closeSessionTab = (id: string) => {
    const current = openSessionIds();
    const index = current.indexOf(id);
    if (index < 0) return;
    const next = current.filter((value) => value !== id);
    setOpenSessionIds(next);
    setScrollOffset(0);
    setClosedSessionIds((ids) => [...ids.filter((value) => value !== id), id].slice(-9));
    if (session.activeSession?.id !== id) return;
    setQueuedPrompts([]);
    setAttachments([]);
    if (busy()) {
      agent.cancel();
      permission.denyAll();
      setBusy(false);
      setActivity("");
    }
    const fallback = next[Math.min(index, next.length - 1)];
    if (fallback) {
      session.select(fallback);
      route.navigate({ type: "session", sessionId: fallback });
      setMessages([...session.messages]);
    } else {
      route.navigate({ type: "home" });
      setMessages([]);
    }
  };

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

  const cycleSessionTab = (direction: number) => {
    const ids = openSessionIds();
    if (ids.length < 2) return;
    const current = ids.indexOf(session.activeSession?.id ?? "");
    const start = current < 0 ? 0 : current;
    const next = ids[(start + direction + ids.length) % ids.length];
    if (next) switchSession(next);
  };

  const reopenSessionTab = () => {
    const closed = closedSessionIds();
    for (let index = closed.length - 1; index >= 0; index--) {
      const id = closed[index];
      if (!id) continue;
      const stored = props.store.getSession(id);
      if (!stored || stored.directory !== props.directory) continue;
      setClosedSessionIds(closed.slice(0, index));
      switchSession(id);
      return;
    }
    setClosedSessionIds([]);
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

  const applyModel = (value: string) => {
    try {
      props.providers.resolveModel(value);
      setModel(value);
      const id = session.activeSession?.id;
      if (id) props.store.updateSession(id, { model: value });
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const applyAgent = (value: string) => {
    const selected = props.agents.get(value);
    if (!selected || selected.mode === "subagent") {
      setError("Unknown agent: " + value);
      return;
    }
    setAgentName(selected.name);
    const id = session.activeSession?.id;
    if (id) props.store.updateSession(id, { agent: selected.name });
    setError(undefined);
  };

  const applyTheme = (value: string) => {
    const selected = THEMES.find((item) => item.name === value || item.label.toLowerCase() === value.toLowerCase());
    if (!selected) {
      setError("Unknown theme: " + value);
      return;
    }
    try {
      setTheme(getTheme(selected.name));
      writeSettings({ ...readSettings(), theme: selected.name });
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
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

  const runSlashCommand = (command: string) => {
    const [name, ...rest] = command.slice(1).trim().split(/\s+/);
    const arg = rest.join(" ").trim();
    switch (name) {
      case "new":
      case "clear":
        createNewSession();
        return;
      case "sessions":
      case "resume":
      case "continue":
        openSessionsDialog();
        return;
      case "model":
      case "models":
        if (arg) applyModel(arg);
        else openModelsDialog();
        return;
      case "agent":
        if (arg) applyAgent(arg);
        else openAgentsDialog();
        return;
      case "theme":
      case "themes":
        if (arg) applyTheme(arg);
        else openThemesDialog();
        return;
      case "settings":
        openSettingsDialog();
        return;
      case "providers":
      case "connect":
        openProvidersDialog();
        return;
      case "git":
        openGitStatusDialog();
        return;
      case "diffs":
        void openDiffsDialog();
        return;
      case "worktrees":
        void openWorktreesDialog();
        return;
      case "mcp":
        openMcpDialog();
        return;
      case "tools":
        openToolsDialog();
        return;
      case "usage":
      case "stats":
        openUsageDialog();
        return;
      case "status": {
        const active = session.activeSession;
        setNotice([
          "Project: " + props.directory,
          "Session: " + (active?.title ?? "none"),
          "Agent: " + agentName(),
          "Model: " + (model() ?? "not selected"),
          "Git: " + (props.git.isRepo ? (props.git.branch ?? "detached") + " · " + (props.git.status ?? "unknown") : "not a repository"),
        ].join(" · "));
        setError(undefined);
        return;
      }
      case "disconnect":
        if (!arg) {
          setError("Usage: /disconnect <provider>");
          return;
        }
        if (removeCredential(arg)) {
          props.providers.refresh(arg);
          setNotice("Disconnected provider " + arg + ".");
          setError(undefined);
        } else {
          setError("No stored API key found for " + arg + ".");
        }
        return;
      case "reasoning":
      case "thinking":
        setShowReasoning((value) => !value);
        return;
      case "expand":
      case "details":
        setExpanded((value) => !value);
        return;
      case "editor":
        void openPromptEditor();
        return;
      case "image":
        if (!arg) {
          setError(attachments().length ? "Attached: " + attachments().join(", ") : "Usage: /image <path>");
          return;
        }
        try {
          const image = loadImage(arg, props.directory);
          setAttachments((items) => [...items, image.path ?? arg]);
          setError(undefined);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        return;
      case "init":
        void submit(INIT_PROMPT);
        return;
      case "rename": {
        const activeId = session.activeSession?.id;
        if (!activeId || !arg) {
          setError("Usage: /rename <new session title>");
          return;
        }
        if (session.rename(activeId, arg)) {
          setNotice("Session renamed to " + arg);
          setError(undefined);
        } else {
          setError("Could not rename this session.");
        }
        return;
      }
      case "delete": {
        const activeId = session.activeSession?.id;
        if (!activeId) {
          setError("No active session to delete.");
          return;
        }
        setPendingDeleteSessionId(activeId);
        dialogs.open({ kind: "sessionDeleteConfirm", query: "", index: 0 }, [
          { value: "confirm", label: "Delete session", hint: "This permanently deletes the session and its messages" },
          { value: "cancel", label: "Cancel" },
        ]);
        return;
      }
      case "timeline":
        openTimelineDialog();
        return;
      case "undo":
        requestSnapshotAction("undo");
        return;
      case "redo":
        requestSnapshotAction("redo");
        return;
      case "export":
        exportSession(arg.toLowerCase() === "json" ? "json" : "markdown");
        return;
      case "commands":
        setError(fileCommands.length ? "Commands: " + fileCommands.map((item) => "/" + item.name).join(", ") : "No file commands found.");
        return;
      case "help":
        openHelpDialog();
        return;
      case "quit":
      case "exit":
      case "q":
        renderer.destroy();
        return;
      default: {
        const fileCommand = fileCommands.find((item) => item.name === name);
        if (fileCommand) {
          void submit(renderCommand(fileCommand, arg));
          return;
        }
        setError("Unknown command /" + name + " — press Ctrl+P for the command palette.");
      }
    }
  };

  const submit = async (value: string, queuedImages?: string[]) => {
    const prompt = value.trim();
    if (!prompt) return;
    if (prompt.startsWith("/")) {
      setInput("");
      setCompletion(undefined);
      promptHistory.reset();
      runSlashCommand(prompt);
      return;
    }
    if (busy()) {
      const images = queuedImages ?? attachments();
      setAttachments([]);
      setQueuedPrompts((items) => [...items, { prompt, images }]);
      promptHistory.add(prompt);
      setInput("");
      setCompletion(undefined);
      setNotice("Prompt queued (" + (queuedPrompts().length + 1) + ").");
      return;
    }
    const selectedModel = model();
    if (!selectedModel) {
      setError("No model configured. Configure a provider and select a model before sending a prompt.");
      return;
    }

    try {
      props.providers.resolveModel(selectedModel);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }

    const active = session.activeSession;
    const target = route.data.type === "session" && active && openSessionIds().includes(active.id)
      ? active
      : session.create({ agent: agentName(), model: selectedModel });
    setOpenSessionIds((ids) => ids.includes(target.id) ? ids : [...ids, target.id].slice(-9));
    route.navigate({ type: "session", sessionId: target.id });
    promptHistory.add(prompt);
    setScrollOffset(0);
    setInput("");
    setCompletion(undefined);
    setError(undefined);
    setBusy(true);
    setActivity("Starting agent…");
    const images = queuedImages ?? attachments();
    setAttachments([]);

    await agent.run({
      prompt,
      sessionId: target.id,
      agent: agentName(),
      model: selectedModel,
      ...(images.length ? { images } : {}),
    }, {
      onSuccess: (result) => {
        session.refresh();
        setMessages([...session.messages]);
        if (result.error) setError(result.error);
      },
      onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
      onFinally: () => {
        setBusy(false);
        setActivity("");
        const next = queuedPrompts()[0];
        if (next) {
          setQueuedPrompts((items) => items.slice(1));
          void submit(next.prompt, next.images);
        }
      },
    });
  };

  const todoHeight = () => todos().length ? Math.min(todos().length, 4) + 1 : 0;
  const contentHeight = () => Math.max(3, dimensions().height - 5 - (permission.pending ? 4 : 0) - (dialogs.dialog ? 11 : 0) - todoHeight());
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
  const visible = createMemo(() => sliceTranscript(transcript(), contentHeight(), scrollOffset()));
  const visibleCompletions = createMemo(() => {
    const state = completion();
    if (!state) return [];
    const limit = 5;
    const start = Math.min(Math.max(0, state.index - limit + 1), Math.max(0, state.items.length - limit));
    return state.items.slice(start, start + limit).map((item, offset) => ({ item, index: start + offset }));
  });
  const sessions = createMemo(() => session.sessions.map((item) => ({ id: item.id, title: item.title })));
  const openTabs = createMemo(() => openSessionIds().flatMap((id) => {
    const item = session.sessions.find((entry) => entry.id === id);
    return item ? [{ id: item.id, title: item.title }] : [];
  }));
  const homeLines = createMemo(() => [
    { text: "CODEAGENT", color: theme().colors.accent, bold: true },
    { text: "AI coding agent for your terminal", color: theme().colors.text },
    { text: "" },
    { text: props.directory, color: theme().colors.muted },
    { text: "" },
    { text: "Start a task", color: theme().colors.assistant, bold: true },
    { text: "Describe what you want to build, inspect, or change.", color: theme().colors.text },
    { text: "Your existing providers, tools, permissions, and session store are used.", color: theme().colors.dim },
  ]);

  return (
    <box flexDirection="column" height={dimensions().height} backgroundColor={theme().colors.bg}>
      <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text fg={theme().colors.accent} wrapMode="none">CodeAgent</text>
        <text fg={theme().colors.muted} wrapMode="none">{props.directory}</text>
      </box>
      <SessionTabsBar
        sessions={openTabs()}
        activeSessionId={session.activeSession?.id}
        colors={theme().colors}
        onSelect={switchSession}
        onClose={closeSessionTab}
        canReopen={closedSessionIds().length > 0}
        onReopen={reopenSessionTab}
        onNew={createNewSession}
      />
      <Switch fallback={<HomeScreen
        height={contentHeight()}
        lines={homeLines()}
        totalLines={homeLines().length}
        scrollOffset={0}
        colors={theme().colors}
        sessions={sessions()}
        showRecent={dimensions().width >= 100}
        onSelectSession={switchSession}
      />}>
        <Match when={route.data.type === "home"}>
          <HomeScreen
            height={contentHeight()}
            lines={homeLines()}
            totalLines={homeLines().length}
            scrollOffset={0}
            colors={theme().colors}
            sessions={sessions()}
            showRecent={dimensions().width >= 100}
            onSelectSession={switchSession}
          />
        </Match>
        <Match when={route.data.type === "session"}>
          <SessionScreen
            height={contentHeight()}
            sidebarWidth={26}
            showSidebar={showSidebar() && dimensions().width >= 100}
            showScrollbar={showScrollbar()}
            sessions={sessions()}
            currentSessionId={session.activeSession?.id}
            onSelectSession={switchSession}
            lines={visible().lines}
            totalLines={transcript().length}
            scrollOffset={scrollOffset()}
            aboveLine={visible().above > 0 ? `↑ ${visible().above} earlier lines` : undefined}
            colors={theme().colors}
          />
        </Match>
      </Switch>
      <Show when={todos().length > 0}>
        <box flexDirection="column" height={todoHeight()} paddingLeft={1} paddingRight={1}>
          <text fg={theme().colors.dim} wrapMode="none">Tasks</text>
          <For each={todos().slice(0, 4)}>
            {(todo) => (
              <text
                fg={todo.status === "completed" ? theme().colors.dim : todo.status === "in_progress" ? theme().colors.accent : theme().colors.text}
                wrapMode="none"
                truncate
              >
                {todo.status === "completed" ? "✓ " : todo.status === "in_progress" ? "› " : "· "}{todo.content}
              </text>
            )}
          </For>
        </box>
      </Show>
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
      <Show when={permission.pending}>
        {(request) => (
          <box
            borderStyle="rounded"
            borderColor={theme().colors.warning}
            paddingLeft={1}
            paddingRight={1}
            flexDirection="column"
          >
            <text fg={theme().colors.warning} wrapMode="none" truncate>Permission required · {request().title}</text>
            <text fg={theme().colors.muted} wrapMode="none" truncate>{request().action} · {request().resource}</text>
            <Show when={request().details}>
              <text fg={theme().colors.text}>{request().details}</text>
            </Show>
            <box flexDirection="row" gap={2}>
              <text fg={theme().colors.success} onMouseUp={() => permission.answer("allow")}>[A] Allow once</text>
              <text fg={theme().colors.accent} onMouseUp={() => permission.answer("always")}>[Y] Always</text>
              <text fg={theme().colors.error} onMouseUp={() => permission.answer("deny")}>[D] Deny</text>
            </box>
          </box>
        )}
      </Show>
      <Show when={dialogs.dialog?.kind === "providerAuth"}>
        <box
          borderStyle="rounded"
          borderColor={theme().colors.accent}
          paddingLeft={1}
          paddingRight={1}
          height={4}
          flexDirection="column"
        >
          <text fg={theme().colors.accent}>API key · {authProvider()}</text>
          <text fg={theme().colors.text}>{"•".repeat(secretInput().length)}▌</text>
          <text fg={theme().colors.dim}>Enter: save securely · Esc: cancel</text>
        </box>
      </Show>
      <DialogHost
        colors={theme().colors}
        height={10}
        onSelect={(state: DialogState, item: DialogItem) => {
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
                    setOpenSessionIds((ids) => ids.includes(next.id) ? ids : [...ids, next.id].slice(-9));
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
        }}
      />
      <Show when={attachments().length > 0}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={theme().colors.dim} wrapMode="none" truncate>Attachments: {attachments().join(", ")}</text>
        </box>
      </Show>
      <Show when={queuedPrompts().length > 0}>
        <row paddingLeft={1} paddingRight={1} gap={2}>
          <text fg={theme().colors.accent} wrapMode="none" truncate>Queued prompts: {queuedPrompts().length}</text>
          <text fg={theme().colors.error} wrapMode="none" onMouseUp={() => setQueuedPrompts([])}>[Clear queue]</text>
        </row>
      </Show>
      <Show when={completion()}>
        <box
          borderStyle="rounded"
          borderColor={theme().colors.border}
          paddingLeft={1}
          paddingRight={1}
          height={Math.min(completion()?.items.length ?? 0, 5) + 1}
          flexDirection="column"
        >
          <For each={visibleCompletions()}>
            {(entry) => (
              <text
                wrapMode="none"
                truncate
                onMouseUp={() => acceptCompletion(1, entry.index)}
              >
                <span style={{
                  fg: entry.index === completion()?.index ? theme().colors.selectionText : theme().colors.text,
                  bg: entry.index === completion()?.index ? theme().colors.accent : undefined,
                }}>
                  {entry.index === completion()?.index ? "› " : "  "}{entry.item}
                </span>
              </text>
            )}
          </For>
        </box>
      </Show>
      <PromptComposer
        height={4}
        borderColor={busy() ? theme().colors.accent : theme().colors.border}
        colors={theme().colors}
        value={input()}
        disabled={Boolean(dialogs.dialog)}
        onChange={(value, cursorOffset) => {
          setInput(value);
          if (expectedHistoryValue === value) expectedHistoryValue = undefined;
          else {
            expectedHistoryValue = undefined;
            promptHistory.reset();
          }
          setCompletion(computeCompletion(value, cursorOffset ?? value.length));
        }}
        onReady={setComposer}
        onSubmit={(value) => void submit(value)}
        onInterrupt={cancelRun}
      />
      <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text fg={theme().colors.dim} wrapMode="none">{busy() ? activity() || "Agent is working…" : `${agentName()} · ${model() ?? "no model"}`}</text>
        <text fg={busy() ? theme().colors.error : theme().colors.dim} wrapMode="none" onMouseUp={busy() ? cancelRun : undefined}>{busy() ? "[Stop · Esc]" : "Enter: send"}</text>
      </box>
    </box>
  );
}
