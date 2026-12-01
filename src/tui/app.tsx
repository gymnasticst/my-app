/** @jsxImportSource @opentui/react */
import React, { useEffect, useRef, useState } from "react";
import { Box, Text, useApp, useInput, usePaste, useTerminalSize } from "./opentui-compat.js";
import { applyAgentEvent } from "./events.js";
import { openExternalEditor } from "./editor.js";
import { createTuiClipboard } from "./clipboard.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { Config } from "../core/config/schema.js";
import { readSettings, writeSettings } from "../core/config/loader.js";
import type { SessionStore } from "../core/session/db.js";
import type { SnapshotStore } from "../core/session/snapshots.js";
import type { ProviderRegistry } from "../core/providers/registry.js";
import type { AgentDefinition } from "../core/agent/agents.js";
import { AgentRuntime, type AgentEvent } from "../core/agent/runtime.js";
import type { AskHandler, PermissionAnswer, PermissionRequest } from "../core/permission/engine.js";
import type { Part, Session, SessionMessage, TodoItem } from "../core/session/model.js";
import { sessionToJson, sessionToMarkdown } from "../core/session/export.js";
import { buildTranscript, sliceTranscript, wrappedInputLines, type ViewLine } from "./viewport.js";
import { getTheme, THEMES, type Theme } from "./themes.js";
import { settingCategory } from "./settings.js";
import { BRAND, VERSION } from "../brand.js";
import type { UpdateCheckResult } from "../util/update-check.js";
import { walkFiles } from "../core/tools/path-utils.js";
import { truncate } from "../util/text.js";
import { errorMessage } from "../util/errors.js";
import { INIT_PROMPT } from "../cli/commands/init.js";
import { loadCommands, renderCommand } from "../core/commands/loader.js";
import { loadImage } from "../core/attachments.js";
import { summarizeMessages } from "../core/usage/stats.js";
import { formatUsd } from "../core/usage/pricing.js";
import { listWorktrees, type GitInfo } from "../util/git.js";
import { credentialSource, saveCredential } from "../core/auth/store.js";
import { parseCommandLine, validateMcpServerName } from "./mcp-input.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../core/config/loader.js";
import { uiSettings, settingValue, updateSetting, cycleSetting, settingLabel } from "./settings.js";
import { KEYBIND_DEFAULTS, keybindLabel, keybindLeaderMatches, keybindMatches } from "./keybind.js";
import {
  cycleTabIndex,
  recordClosedTab,
  reopenLastClosedTab,
  type TabState,
} from "./tab-state.js";
import { enqueuePrompt, dequeuePrompt, type QueuedPrompt } from "./prompt-queue.js";

type DialogKind = "palette" | "sessions" | "sessionActions" | "sessionRename" | "sessionDeleteConfirm" | "models" | "theme" | "agents" | "settings" | "keybindEdit" | "mcp" | "mcpAddName" | "mcpAddCommand" | "mcpAddRemoteName" | "mcpAddRemoteUrl" | "providers" | "providerAuth" | "status" | "usage" | "timeline" | "timelineActions" | "worktrees" | "diffs" | "diffView" | "help";

interface DialogState {
  kind: DialogKind;
  query: string;
  index: number;
  category?: string;
}

interface DialogItem {
  value: string;
  label: string;
  hint?: string;
}

interface CompletionState {
  start: number;
  end: number;
  items: string[];
  index: number;
  kind: "file" | "command";
}

interface PermissionQueueEntry {
  request: PermissionRequest;
  resolve: (answer: PermissionAnswer) => void;
}

const SLASH_COMMANDS: Array<{ name: string; hint: string }> = [
  { name: "/new", hint: "start a new session (alias: /clear)" },
  { name: "/clear", hint: "start a new session" },
  { name: "/sessions", hint: "switch session (aliases: /resume, /continue)" },
  { name: "/resume", hint: "switch to a previous session" },
  { name: "/model", hint: "change model (alias: /models; or /model provider/model)" },
  { name: "/models", hint: "list and select models" },
  { name: "/agent", hint: "change agent" },
  { name: "/theme", hint: "change theme (alias: /themes)" },
  { name: "/themes", hint: "list and select themes" },
  { name: "/settings", hint: "open application settings" },
  { name: "/editor", hint: "edit the current prompt in VISUAL or EDITOR" },
  { name: "/mcp", hint: "manage MCP servers" },
  { name: "/providers", hint: "connect AI providers and manage API keys (alias: /connect)" },
  { name: "/connect", hint: "connect an AI provider" },
  { name: "/status", hint: "show model, agent, project and runtime status" },
  { name: "/usage", hint: "show token usage and estimated cost" },
  { name: "/timeline", hint: "view file checkpoints and undo or redo changes" },
  { name: "/worktrees", hint: "list Git worktrees" },
  { name: "/diffs", hint: "review file changes from agent tool calls" },
  { name: "/undo", hint: "restore files changed by the last step" },
  { name: "/redo", hint: "re-apply the undone step" },
  { name: "/export", hint: "export conversation (md or json)" },
  { name: "/init", hint: "generate AGENTS.md for this project" },
  { name: "/reasoning", hint: "toggle reasoning display (alias: /thinking)" },
  { name: "/thinking", hint: "toggle reasoning display" },
  { name: "/expand", hint: "toggle full tool output (alias: /details)" },
  { name: "/details", hint: "toggle tool execution details" },
  { name: "/image", hint: "attach an image to the next prompt" },
  { name: "/stats", hint: "session tokens and estimated cost" },
  { name: "/commands", hint: "list file-based commands" },
  { name: "/help", hint: "keyboard shortcuts" },
  { name: "/quit", hint: "leave CodeAgent (aliases: /exit, /q)" },
  { name: "/exit", hint: "leave CodeAgent" },
];

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

function shortPath(path: string): string {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function elapsedLabel(startedAt: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function filterItems(items: DialogItem[], query: string): DialogItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) =>
    `${item.label} ${item.value} ${item.hint ?? ""}`.toLowerCase().includes(needle),
  );
}

export interface AppProps {
  directory: string;
  config: Config;
  store: SessionStore;
  snapshots: SnapshotStore;
  providers: ProviderRegistry;
  agents: Map<string, AgentDefinition>;
  initialSessionId?: string;
  initialModel?: string;
  initialAgent: string;
  initialTheme: string;
  git: GitInfo;
  updateCheck?: Promise<UpdateCheckResult | undefined>;
}

export function App(props: AppProps): React.ReactNode {
  const { directory, store, snapshots, providers, agents, git, config } = props;
  const [appConfig, setAppConfig] = useState<Config>(config);
  const { renderer, exit, suspend, resume } = useApp();
  const [clipboard] = useState(() => createTuiClipboard(renderer));
  const { columns, rows } = useTerminalSize();

  const initialSession = props.initialSessionId ? store.getSession(props.initialSessionId) : undefined;

  const [tabs, setTabs] = useState<TabState[]>([
    {
      sessionId: initialSession?.id,
      title: initialSession?.title ?? "new session",
    },
  ]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [messages, setMessages] = useState<SessionMessage[]>(() =>
    props.initialSessionId ? store.listMessages(props.initialSessionId) : [],
  );
  const [todos, setTodos] = useState<TodoItem[]>(initialSession?.todo ?? []);
  const [model, setModel] = useState<string | undefined>(props.initialModel);
  const [agentName, setAgentName] = useState(props.initialAgent);
  const [theme, setTheme] = useState<Theme>(() => getTheme(props.initialTheme));
  const [input, setInput] = useState("");
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [status, setStatus] = useState<string | undefined>();
  const [notificationHistory, setNotificationHistory] = useState<Array<{ text: string; at: number }>>([]);
  const [errorText, setErrorText] = useState<string | undefined>();
  const [dialog, setDialog] = useState<DialogState | undefined>();
  const [dialogItems, setDialogItems] = useState<DialogItem[]>([]);
  const [completion, setCompletion] = useState<CompletionState | undefined>();
  const [scrollOffset, setScrollOffset] = useState(0);
  const [expanded, setExpanded] = useState(config.session?.tool_output === "full");
  const [showReasoning, setShowReasoning] = useState(config.session?.thinking ? config.session.thinking === "show" : true);
  const [permission, setPermission] = useState<PermissionRequest | undefined>();
  const [permissionChoice, setPermissionChoice] = useState(0);
  const [spinnerFrame, setSpinnerFrame] = useState(0);
  const [startedAt, setStartedAt] = useState<number>(Date.now());
  const [clock, setClock] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [reloadTick, setReloadTick] = useState(0);
  const [fileCommands] = useState(() => loadCommands(directory));
  const [attachments, setAttachments] = useState<string[]>([]);
  const [queuedCount, setQueuedCount] = useState(0);

  const sessionId = tabs[activeIndex]?.sessionId;
  const sessionIdRef = useRef<string | undefined>(sessionId);
  const tabsRef = useRef(tabs);
  const activeRef = useRef(activeIndex);
  const modelRef = useRef(model);
  const agentRef = useRef(agentName);
  const themeRef = useRef(theme);
  const busyRef = useRef(busy);
  const cursorRef = useRef(cursor);
  const inputRef = useRef(input);
  const dialogRef = useRef(dialog);
  const historyRef = useRef(history);
  const historyIndexRef = useRef(historyIndex);
  const draftRef = useRef("");
  const filesRef = useRef<Array<{ relative: string }> | undefined>(undefined);
  const runtimeRef = useRef<AgentRuntime | undefined>(undefined);
  const controllerRef = useRef<AbortController | undefined>(undefined);
  const runSeqRef = useRef(0);
  const eventRef = useRef<(event: AgentEvent) => void>(() => undefined);
  const flushRef = useRef<() => void>(() => undefined);
  const pendingRef = useRef<AgentEvent[]>([]);
  const permissionQueueRef = useRef<PermissionQueueEntry[]>([]);
  const closedTabsRef = useRef<Array<{ tab: TabState; index: number }>>([]);
  const modelFetchRef = useRef(0);
  const queuedPromptsRef = useRef<QueuedPrompt[]>([]);
  const submitPromptRef = useRef<(text: string, images?: string[]) => Promise<void>>(async () => undefined);
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopConfirmRef = useRef(false);
  const stopConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ctrlCPressedRef = useRef(false);
  const ctrlCTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ctrlCHandlerRef = useRef<() => void>(() => undefined);
  const transcriptHeightRef = useRef(6);
  const readyRef = useRef(runtimeReady);
  const attachmentsRef = useRef(attachments);
  const leaderPendingRef = useRef(false);
  const leaderTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  sessionIdRef.current = sessionId;
  tabsRef.current = tabs;
  activeRef.current = activeIndex;
  modelRef.current = model;
  agentRef.current = agentName;
  themeRef.current = theme;
  busyRef.current = busy;
  cursorRef.current = cursor;
  inputRef.current = input;
  dialogRef.current = dialog;
  historyRef.current = history;
  historyIndexRef.current = historyIndex;
  readyRef.current = runtimeReady;
  attachmentsRef.current = attachments;

  const notify = (text: string) => {
    setStatus(text);
    setNotificationHistory((items) => [{ text, at: Date.now() }, ...items].slice(0, 8));
    if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = setTimeout(() => setStatus(undefined), 7000);
  };

  useEffect(() => {
    if (!props.updateCheck) return;
    let active = true;
    void props.updateCheck
      .then((update) => {
        if (active && update?.updateAvailable) {
          notify(`CodeAgent ${update.latestVersion} is available (installed ${update.currentVersion}). Run ca upgrade to update.`);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [props.updateCheck]);

  useEffect(() => {
    renderer.console.onCopySelection = async (text: string) => {
      if (!text) return;
      try {
        await clipboard.write(text);
        notify("Copied selected text.");
      } catch (error) {
        notify(`Clipboard copy failed: ${errorMessage(error)}`);
      }
      renderer.clearSelection();
    };
    return () => {
      void clipboard.dispose();
    };
  }, [clipboard, renderer]);

  const denyAllPermissions = () => {
    const pending = permissionQueueRef.current.splice(0);
    for (const entry of pending) entry.resolve("deny");
    setPermission(undefined);
  };

  const cancelRun = (text?: string) => {
    queuedPromptsRef.current = [];
    setQueuedCount(0);
    runSeqRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = undefined;
    busyRef.current = false;
    setBusy(false);
    denyAllPermissions();
    if (text) notify(text);
  };

  const refreshSession = (id: string | undefined) => {
    if (!id) return;
    const stored = store.getSession(id);
    setMessages(store.listMessages(id));
    if (stored) {
      setTodos(stored.todo ?? []);
      setTabs((prev) =>
        prev.map((tab, index) =>
          index === activeRef.current && tab.sessionId === id ? { ...tab, title: stored.title } : tab,
        ),
      );
    }
  };

  const bindSession = (id: string, title?: string) => {
    sessionIdRef.current = id;
    setTabs((prev) =>
      prev.map((tab, index) =>
        index === activeRef.current ? { ...tab, sessionId: id, title: title ?? tab.title } : tab,
      ),
    );
  };

  const setModelValue = (ref: string) => {
    setModel(ref);
    modelRef.current = ref;
  };

  const setAgentValue = (name: string) => {
    setAgentName(name);
    agentRef.current = name;
  };

  const loadTab = (tab: TabState) => {
    sessionIdRef.current = tab.sessionId;
    if (!tab.sessionId) {
      setMessages([]);
      setTodos([]);
      setScrollOffset(0);
      setErrorText(undefined);
      return;
    }
    const session = store.getSession(tab.sessionId);
    setMessages(store.listMessages(tab.sessionId));
    setTodos(session?.todo ?? []);
    setScrollOffset(0);
    setErrorText(undefined);
    if (session?.model) setModelValue(session.model);
    if (session?.agent) setAgentValue(session.agent);
  };

  const switchTo = (index: number) => {
    if (index === activeRef.current || !tabsRef.current[index]) return;
    cancelRun();
    activeRef.current = index;
    setActiveIndex(index);
    setDialog(undefined);
    setCompletion(undefined);
    loadTab(tabsRef.current[index]!);
  };

  const cycleTabs = (direction: 1 | -1) => {
    const next = cycleTabIndex(tabsRef.current.length, activeRef.current, direction);
    if (next !== undefined) switchTo(next);
  };

  const newTab = () => {
    if (tabsRef.current.length >= 9) {
      notify("Maximum of 9 tabs — close one with ctrl+w.");
      return;
    }
    cancelRun();
    const next = [...tabsRef.current, { title: "new session" }];
    tabsRef.current = next;
    const index = next.length - 1;
    activeRef.current = index;
    setTabs(next);
    setActiveIndex(index);
    sessionIdRef.current = undefined;
    setMessages([]);
    setTodos([]);
    setScrollOffset(0);
    setErrorText(undefined);
    setDialog(undefined);
    setCompletion(undefined);
  };

  const closeTab = () => {
    cancelRun();
    const index = activeRef.current;
    const closing = tabsRef.current[index];
    if (closing) {
      closedTabsRef.current = recordClosedTab(closedTabsRef.current, closing, index);
    }
    const next = tabsRef.current.slice();
    next.splice(index, 1);
    if (!next.length) next.push({ title: "new session" });
    tabsRef.current = next;
    const newIndex = Math.min(index, next.length - 1);
    activeRef.current = newIndex;
    setTabs(next);
    setActiveIndex(newIndex);
    setDialog(undefined);
    setCompletion(undefined);
    loadTab(next[newIndex]!);
  };

  const reopenTab = () => {
    if (tabsRef.current.length >= 9) {
      notify("Maximum of 9 tabs — close one before reopening a tab.");
      return;
    }
    const restored = reopenLastClosedTab(
      closedTabsRef.current,
      tabsRef.current,
      (tab) => !tab.sessionId || Boolean(store.getSession(tab.sessionId)),
    );
    if (!restored) {
      notify("No recently closed tabs to reopen.");
      return;
    }
    cancelRun();
    closedTabsRef.current = restored.stack;
    tabsRef.current = restored.tabs;
    activeRef.current = restored.activeIndex;
    setTabs(restored.tabs);
    setActiveIndex(restored.activeIndex);
    setDialog(undefined);
    setCompletion(undefined);
    loadTab(restored.tab);
    notify(`Reopened ${restored.tab.title}.`);
  };

  const applyTheme = (name: string, persist = true) => {
    const nextTheme = getTheme(name);
    setTheme(nextTheme);
    themeRef.current = nextTheme;
    if (!persist) return;
    try {
      writeSettings({ ...readSettings(), theme: nextTheme.name });
    } catch (error) {
      notify(`Theme applied, but settings were not saved: ${errorMessage(error)}`);
    }
  };

  const applyModel = (ref: string) => {
    if (!ref) return;
    try {
      providers.resolveModel(ref);
    } catch (error) {
      notify(errorMessage(error));
      return;
    }
    setModelValue(ref);
    const id = sessionIdRef.current;
    if (id) {
      try {
        store.updateSession(id, { model: ref });
      } catch {
        // session may not exist yet for a fresh tab
      }
    }
    notify(`Model: ${ref}`);
    setDialog(undefined);
  };

  const applyAgent = (name: string) => {
    const agent = agents.get(name);
    if (!agent || agent.mode === "subagent") {
      notify(`Unknown agent: ${name}`);
      return;
    }
    setAgentValue(name);
    const id = sessionIdRef.current;
    if (id) {
      try {
        store.updateSession(id, { agent: name });
      } catch {
        // session may not exist yet
      }
    }
    notify(`Agent: ${name}`);
    setDialog(undefined);
  };

  const doUndo = () => {
    const id = sessionIdRef.current;
    if (!id) {
      notify("Nothing to undo yet.");
      return;
    }
    try {
      const result = snapshots.undo(id);
      notify(`Undone: ${result.restored.length} restored, ${result.removed.length} removed.`);
    } catch (error) {
      notify(errorMessage(error));
    }
  };

  const doRedo = () => {
    const id = sessionIdRef.current;
    if (!id) {
      notify("Nothing to redo yet.");
      return;
    }
    try {
      const result = snapshots.redo(id);
      notify(`Redone: ${result.restored.length} restored, ${result.removed.length} removed.`);
    } catch (error) {
      notify(errorMessage(error));
    }
  };

  const exportConversation = (format: "md" | "json", sessionId?: string) => {
    const id = sessionId ?? sessionIdRef.current;
    if (!id) {
      notify("Nothing to export yet.");
      return;
    }
    const session = store.getSession(id);
    if (!session) {
      notify("Session not found.");
      return;
    }
    const stored = store.listMessages(id);
    const content = format === "json" ? sessionToJson(session, stored) : sessionToMarkdown(session, stored);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `ca-${session.id.slice(-6)}-${stamp}.${format}`;
    try {
      const path = join(directory, name);
      writeFileSync(path, content, { mode: 0o600 });
      notify(`Exported to ${name}`);
    } catch (error) {
      notify(`Export failed: ${errorMessage(error)}`);
    }
  };

  const submitPrompt = async (text: string, queuedImages?: string[]) => {
    const prompt = text.trim();
    if (!prompt) return;
    if (busyRef.current) {
      notify("Busy — press esc to stop the current run.");
      return;
    }
    if (!readyRef.current || !runtimeRef.current) {
      notify("CodeAgent is still starting MCP servers…");
      return;
    }
    if (!modelRef.current) {
      notify("No model configured. Press ctrl+k or run `ca auth login <provider>`.");
      openDialog("models");
      return;
    }

    setInput("");
    inputRef.current = "";
    setCursor(0);
    cursorRef.current = 0;
    setCompletion(undefined);
    setErrorText(undefined);
    if (appConfig.session?.submit_scroll !== "keep") setScrollOffset(0);
    setStartedAt(Date.now());
    setBusy(true);
    busyRef.current = true;

    const pendingImages = queuedImages ?? attachmentsRef.current;
    attachmentsRef.current = [];
    setAttachments([]);

    const localId = `local-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: localId,
        sessionId: sessionIdRef.current ?? "pending",
        role: "user",
        parts: [
          ...pendingImages.map((path) => ({ type: "image" as const, mediaType: "image/*", data: "", path })),
          { type: "text", text: prompt },
        ],
        createdAt: Date.now(),
      },
    ]);

    setHistory((prev) => {
      const next = [...prev.filter((entry) => entry !== prompt), prompt].slice(-200);
      historyRef.current = next;
      return next;
    });
    setHistoryIndex(-1);
    historyIndexRef.current = -1;

    const controller = new AbortController();
    controllerRef.current = controller;
    const seq = ++runSeqRef.current;

    try {
      const result = await runtimeRef.current.run({
        prompt,
        sessionId: sessionIdRef.current,
        agent: agentRef.current,
        model: modelRef.current,
        images: pendingImages,
        signal: controller.signal,
      });
      if (seq !== runSeqRef.current) return;
      if (!sessionIdRef.current) bindSession(result.sessionId, result.session.title);
      refreshSession(result.sessionId);
      if (result.error) setErrorText(result.error);
    } catch (error) {
      if (seq !== runSeqRef.current) return;
      const message = errorMessage(error);
      if (!/abort/i.test(message)) setErrorText(message);
    } finally {
      if (seq === runSeqRef.current) {
        setBusy(false);
        busyRef.current = false;
        controllerRef.current = undefined;
        if (appConfig.attention?.sound) process.stdout.write("\x07");
        if (appConfig.attention?.notifications) {
          process.stdout.write(`\x1b]9;CodeAgent: ${errorText ? "Run needs attention" : "Task completed"}\x07`);
        }

        const queued = dequeuePrompt(queuedPromptsRef.current);
        if (queued) {
          queuedPromptsRef.current = queued.rest;
          setQueuedCount(queued.rest.length);
          notify(queued.rest.length
            ? `Starting queued prompt · ${queued.rest.length} remaining.`
            : "Starting queued prompt.");
          void submitPromptRef.current(queued.next.text, queued.next.images);
        }
      }
    }
  };
  submitPromptRef.current = submitPrompt;

  const openPromptEditor = async () => {
    if (appConfig.prompt?.editor === false) {
      notify("External editor is disabled in settings.");
      return;
    }
    try {
      const edited = await openExternalEditor({
        value: inputRef.current,
        cwd: directory,
        suspend,
        resume,
      });
      setInput(edited);
      inputRef.current = edited;
      setCursor(edited.length);
      cursorRef.current = edited.length;
      cursorRef.current = edited.length;
      setCompletion(undefined);
    } catch (error) {
      notify(`Could not open external editor: ${errorMessage(error)}`);
    }
  };

  const runSlash = (command: string) => {
    const [name, ...rest] = command.slice(1).trim().split(/\s+/);
    const arg = rest.join(" ").trim();
    switch (name) {
      case "new":
      case "clear":
        newTab();
        break;
      case "sessions":
      case "resume":
      case "continue":
        openDialog("sessions");
        break;
      case "model":
      case "models":
        if (arg) applyModel(arg);
        else openDialog("models");
        break;
      case "agent":
        if (arg) applyAgent(arg);
        else openDialog("agents");
        break;
      case "theme":
      case "themes":
        if (arg) applyTheme(arg);
        else openDialog("theme");
        break;
      case "settings":
        openDialog("settings");
        break;
      case "keybinds":
        setDialog({ kind: "settings", query: "Keybinds", index: 0 });
        setDialogItems(itemsFor("settings"));
        break;
      case "editor":
        void openPromptEditor();
        break;
      case "mcp":
        openDialog("mcp");
        break;
      case "providers":
      case "connect":
        openDialog("providers");
        break;
      case "status":
        openDialog("status");
        break;
      case "usage":
        openDialog("usage");
        break;
      case "timeline":
        openDialog("timeline");
        break;
      case "worktrees":
        openDialog("worktrees");
        break;
      case "diffs":
        openDialog("diffs");
        break;
      case "undo":
        doUndo();
        break;
      case "redo":
        doRedo();
        break;
      case "export":
        exportConversation(arg === "json" ? "json" : "md");
        break;
      case "init":
        void submitPrompt(INIT_PROMPT);
        break;
      case "reasoning":
      case "thinking":
        setShowReasoning((value) => !value);
        notify(`Reasoning display ${showReasoning ? "off" : "on"}`);
        break;
      case "expand":
      case "details":
        setExpanded((value) => !value);
        notify(`Tool output ${expanded ? "collapsed" : "expanded"}`);
        break;
      case "image": {
        if (!arg) {
          notify(attachments.length ? `Attached: ${attachments.join(", ")}` : "Usage: /image <path>");
          break;
        }
        try {
          const image = loadImage(arg, directory);
          setAttachments((prev) => [...prev, image.path ?? arg]);
          notify(`Attached ${image.path ?? arg}: ${Math.round((image.bytes ?? 0) / 1024)} KB`);
        } catch (error) {
          notify(errorMessage(error));
        }
        break;
      }
      case "stats": {
        const summary = summarizeMessages(messages, config.pricing);
        if (!summary.byModel.length) {
          notify("No token usage recorded in this session yet.");
          break;
        }
        notify(
          `${summary.messages} responses · ${(summary.input + summary.output).toLocaleString()} tokens · ${formatUsd(summary.cost)}${summary.priced ? "" : " (some models unpriced)"}`,
        );
        break;
      }
      case "commands": {
        const names = fileCommands.map((command) => `/${command.name}`);
        notify(names.length ? `Commands: ${names.join(", ")}` : "No file commands. Add .ca/commands/<name>.md.");
        break;
      }
      case "help":
        openDialog("help");
        break;
      case "quit":
      case "exit":
      case "q":
        quit();
        break;
      default: {
        const command = fileCommands.find((entry) => entry.name === name);
        if (command) {
          void submitPrompt(renderCommand(command, arg));
          break;
        }
        notify(`Unknown command /${name} — press ctrl+p for the palette.`);
      }
    }
  };

  const submitInput = () => {
    const value = inputRef.current;
    if (!value.trim()) return;
    if (value.startsWith("/")) {
      setInput("");
      inputRef.current = "";
      setCursor(0);
      cursorRef.current = 0;
      setCompletion(undefined);
      runSlash(value);
      return;
    }
    void submitPrompt(value);
  };

  const queuePrompt = () => {
    const value = inputRef.current.trim();
    if (!value) {
      notify("Type a prompt before adding it to the queue.");
      return;
    }
    if (!busyRef.current) {
      submitInput();
      return;
    }
    if (value.startsWith("/")) {
      notify("Slash commands cannot be queued. Use them after the current task finishes.");
      return;
    }
    const next = enqueuePrompt(queuedPromptsRef.current, {
      text: value,
      images: [...attachmentsRef.current],
    });
    if (!next) {
      notify("Prompt queue is full (20 items).");
      return;
    }
    queuedPromptsRef.current = next;
    setQueuedCount(next.length);
    setInput("");
    inputRef.current = "";
    setCursor(0);
    cursorRef.current = 0;
    setCompletion(undefined);
    attachmentsRef.current = [];
    setAttachments([]);
    notify(`Prompt added to queue · ${next.length} waiting.`);
  };

  const quit = () => {
    cancelRun();
    exit();
  };

  // A first Ctrl+C cancels active work; a second one exits. Handle both raw
  // OpenTUI key events and terminal-generated SIGINT signals.
  const handleCtrlC = () => {
    if (ctrlCPressedRef.current) {
      ctrlCPressedRef.current = false;
      if (ctrlCTimerRef.current) clearTimeout(ctrlCTimerRef.current);
      ctrlCTimerRef.current = undefined;
      quit();
      return;
    }

    ctrlCPressedRef.current = true;
    if (ctrlCTimerRef.current) clearTimeout(ctrlCTimerRef.current);
    ctrlCTimerRef.current = setTimeout(() => {
      ctrlCPressedRef.current = false;
      ctrlCTimerRef.current = undefined;
    }, 1500);

    if (busyRef.current) cancelRun("Stopped. Press Ctrl+C again to quit.");
    else quit();
  };
  ctrlCHandlerRef.current = handleCtrlC;

  const insertText = (text: string) => {
    const at = cursorRef.current;
    const next = `${inputRef.current.slice(0, at)}${text}${inputRef.current.slice(at)}`;
    setInput(next);
    inputRef.current = next;
    setCursor(at + text.length);
    cursorRef.current = at + text.length;
    setCompletion(undefined);
  };

  const historyStep = (delta: number) => {
    const entries = historyRef.current;
    if (!entries.length) return;
    let index = historyIndexRef.current;
    if (index === -1) {
      draftRef.current = inputRef.current;
      index = entries.length;
    }
    index += delta;
    if (index >= entries.length) {
      setHistoryIndex(-1);
      historyIndexRef.current = -1;
      setInput(draftRef.current);
      inputRef.current = draftRef.current;
      setCursor(draftRef.current.length);
      cursorRef.current = draftRef.current.length;
      return;
    }
    if (index < 0) index = 0;
    const value = entries[index] ?? "";
    setHistoryIndex(index);
    historyIndexRef.current = index;
    setInput(value);
    inputRef.current = value;
    setCursor(value.length);
    cursorRef.current = value.length;
    setCompletion(undefined);
  };

  const itemsFor = (kind: DialogKind, source: Config = appConfig, settingsCategory?: string): DialogItem[] => {
    switch (kind) {
      case "sessions":
        return store.listSessions({ directory, allDirectories: source.tabs?.scope === "global", limit: 60 }).map((session) => ({
          value: session.id,
          label: session.title,
          hint: `${session.model ?? "no model"} · ${relativeTime(session.updatedAt)}`,
        }));
      case "sessionActions":
        return [
          { value: "open", label: "Open session", hint: "switch to this conversation" },
          { value: "rename", label: "Rename session" },
          { value: "fork", label: "Fork session", hint: "create a copy with its history" },
          { value: "export", label: "Export conversation" },
          { value: "delete", label: "Delete session", hint: "requires confirmation" },
        ];
      case "models": {
        const models = providers.configuredModels();
        const items: DialogItem[] = models.map((entry) => ({
          value: entry.ref,
          label: entry.name,
          hint: [
            entry.provider,
            `${Math.round(entry.contextLimit / 1000)}k context`,
            entry.ref === model ? "current" : "",
          ].filter(Boolean).join(" · "),
        }));
        if (!items.length) {
          for (const provider of providers.info()) {
            if (!provider.configured) continue;
            items.push({
              value: `${provider.id}/`,
              label: `${provider.id}/<model>`,
              hint: `type a model id for ${provider.name} (e.g. /model ${provider.id}/gpt-4o)`,
            });
          }
        }
        return items;
      }
      case "theme":
        return THEMES.map((entry) => ({ value: entry.name, label: entry.label, hint: entry.name }));
      case "agents":
        return [...agents.values()]
          .filter((agent) => agent.mode !== "subagent" && !agent.hidden)
          .map((agent) => ({
            value: agent.name,
            label: agent.name,
            hint: [
              truncate(agent.description, Math.max(20, columns - 40)),
              agent.name === agentName ? "current" : "",
            ].filter(Boolean).join(" · "),
          }));
      case "settings":
        return [
          ...uiSettings().map((setting) => ({
            value: setting.id,
            label: setting.title,
            hint: `${setting.category} · ${settingLabel(setting, settingValue(source as unknown as Record<string, unknown>, setting))}`,
          })),
          ...Object.entries(KEYBIND_DEFAULTS).map(([id]) => ({
            value: `keybind:${id}`,
            label: id,
            hint: `Keybinds · ${keybindLabel(source.keybinds, id)}`,
          })),
          {
            value: "keybind:leader",
            label: "Leader key",
            hint: `Keybinds · ${typeof source.keybinds?.leader === "string" ? source.keybinds.leader : "ctrl+x"}`,
          },
        ];
      case "mcp":
        return [
          { value: "__add_local__", label: "+ Add local server", hint: "stdio · command and arguments" },
          { value: "__add_remote__", label: "+ Add remote server", hint: "HTTP · server URL" },
          ...Object.entries(source.mcp ?? {}).map(([name, server]) => ({
            value: name,
            label: name,
            hint: `${server.type} · ${server.enabled === false ? "disabled" : "enabled"} · ${server.type === "remote" ? server.url ?? "" : (server.command ?? []).join(" ")}`,
          })),
        ];
      case "providers":
        return providers.info().map((provider) => ({
          value: provider.id,
          label: provider.name,
          hint: provider.local
            ? "local endpoint · Enter to discover models"
            : provider.configured
              ? `connected · ${provider.credentialSource ?? "configured"}`
              : "no API key · Enter to connect",
        }));
      case "status": {
        const active = tabs[activeIndex];
        const currentSession = active?.sessionId ? store.getSession(active.sessionId) : undefined;
        const selectedProvider = model?.split("/")[0] ?? "not selected";
        return [
          ...notificationHistory.map((entry, index) => ({
            value: "notification-" + index,
            label: "Recent · " + entry.text,
            hint: new Date(entry.at).toLocaleTimeString(),
          })),
          { value: "model", label: "Model", hint: model ?? "not configured" },
          { value: "provider", label: "Provider", hint: selectedProvider },
          { value: "agent", label: "Agent", hint: agentName },
          { value: "project", label: "Project", hint: directory },
          { value: "git", label: "Git", hint: git.isRepo ? `${git.branch ?? "detached"} · ${git.changedFiles?.length ?? 0} changed` : "not a Git repository" },
          { value: "session", label: "Session", hint: currentSession?.id ?? "not started" },
          { value: "sandbox", label: "Shell sandbox", hint: appConfig.sandbox?.enabled ? (appConfig.sandbox.network ? "enabled · network allowed" : "enabled · no network") : "disabled" },
          { value: "mcp", label: "MCP servers", hint: `${Object.keys(appConfig.mcp ?? {}).filter((key) => appConfig.mcp?.[key]?.enabled !== false).length} enabled · ${Object.keys(appConfig.mcp ?? {}).length} configured` },
        ];
      }
      case "usage": {
        const summary = summarizeMessages(messages, appConfig.pricing);
        return [
          { value: "messages", label: "Assistant responses", hint: String(summary.messages) },
          { value: "input", label: "Input tokens", hint: summary.input.toLocaleString() },
          { value: "output", label: "Output tokens", hint: summary.output.toLocaleString() },
          { value: "total", label: "Total tokens", hint: (summary.input + summary.output).toLocaleString() },
          { value: "cost", label: "Estimated cost", hint: `${formatUsd(summary.cost)}${summary.priced ? "" : " · some models unpriced"}` },
          ...summary.byModel.map((entry) => ({
            value: entry.model,
            label: entry.model,
            hint: `${entry.messages} responses · ${(entry.input + entry.output).toLocaleString()} tokens · ${formatUsd(entry.cost)}`,
          })),
        ];
      }
      case "timeline": {
        const activeSession = sessionIdRef.current;
        if (!activeSession) return [];
        return snapshots.list(activeSession, 100).map((snapshot) => ({
          value: snapshot.id,
          label: `${snapshot.state === "undone" ? "Undone" : "Applied"} · ${relativeTime(snapshot.createdAt)}`,
          hint: `${snapshot.files.length} file(s) · ${snapshot.id.slice(-8)}`,
        }));
      }
      case "timelineActions": {
        const snapshot = settingsCategory ? snapshots.get(settingsCategory) : undefined;
        if (!snapshot) return [];
        return snapshot.state === "active"
          ? [{ value: "undo", label: "Undo checkpoint", hint: `${snapshot.files.length} file(s) will be restored` }]
          : snapshot.finalizedAt
            ? [{ value: "redo", label: "Redo checkpoint", hint: "restore the post-run state" }]
            : [];
      }
      case "worktrees":
        return [];
      case "diffs":
        return messages.flatMap((message) =>
          message.parts.flatMap((part) => {
            if (part.type !== "tool" || typeof part.metadata?.diff !== "string") return [];
            const data = part.metadata as Record<string, unknown>;
            const path = typeof data.path === "string" ? data.path : part.title ?? part.name;
            return [{
              value: `${message.id}:${part.callId}`,
              label: path,
              hint: part.title ?? part.name,
            }];
          }),
        ).reverse();

      case "palette":
        return paletteItems();
      default:
        return [];
    }
  };

  const saveKeybind = (action: string, value: string) => {
    if (busyRef.current) {
      notify("Stop the active run before changing keybindings.");
      return;
    }
    try {
      const global = readGlobalConfigFile();
      const keybinds = { ...(global.keybinds ?? {}) } as Record<string, string | boolean>;
      const normalized = value.trim();
      if (!normalized) delete keybinds[action];
      else keybinds[action] = normalized.toLowerCase() === "none" ? false : normalized;
      writeGlobalConfig({ ...global, keybinds });
      const nextRuntime = { ...appConfig, keybinds } as Config;
      setAppConfig(nextRuntime);
      setDialog({ kind: "settings", query: "", index: 0 });
      setDialogItems(itemsFor("settings", nextRuntime));
      notify(`Keybinding updated: ${action} → ${normalized || "default"}`);
    } catch (error) {
      notify(`Could not save keybinding: ${errorMessage(error)}`);
    }
  };

  const resetSetting = (id: string) => {
    const setting = uiSettings().find((entry) => entry.id === id);
    if (!setting) return;
    if (busyRef.current) {
      notify("Stop the active run before changing runtime settings.");
      return;
    }
    try {
      if (setting.id === "theme") {
        applyTheme(setting.defaultValue);
      } else if (setting.id === "animations") {
        writeSettings(updateSetting(readSettings(), setting, setting.defaultValue));
      } else {
        writeGlobalConfig(updateSetting(readGlobalConfigFile(), setting, setting.defaultValue));
      }
      const nextRuntime = updateSetting(appConfig as unknown as Record<string, unknown>, setting, setting.defaultValue) as Config;
      setAppConfig(nextRuntime);
      if (setting.id === "session.thinking") setShowReasoning(setting.defaultValue === "show");
      if (setting.id === "session.tool_output") setExpanded(setting.defaultValue === "full");
      setDialogItems(itemsFor("settings", nextRuntime));
      notify(`${setting.title} reset to default: ${settingLabel(setting, setting.defaultValue)}`);
    } catch (error) {
      notify(`Could not reset ${setting.title}: ${errorMessage(error)}`);
    }
  };

  const changeSetting = (id: string, direction = 1) => {
    const setting = uiSettings().find((entry) => entry.id === id);
    if (!setting) {
      notify(`Unknown setting: ${id}`);
      return;
    }
    if (busyRef.current) {
      notify("Stop the active run before changing runtime settings.");
      return;
    }

    const current = settingValue(appConfig as unknown as Record<string, unknown>, setting);
    const next = cycleSetting(setting, current, direction);
    try {
      const nextRuntime = updateSetting(appConfig as unknown as Record<string, unknown>, setting, next) as Config;
      if (setting.id === "theme") {
        applyTheme(next);
      } else if (setting.id === "animations") {
        writeSettings(updateSetting(readSettings(), setting, next));
      } else {
        writeGlobalConfig(updateSetting(readGlobalConfigFile(), setting, next));
      }

      setAppConfig(nextRuntime);
      if (setting.id === "session.thinking") setShowReasoning(next === "show");
      if (setting.id === "session.tool_output") setExpanded(next === "full");
      if (setting.id === "tabs.mode" || setting.id === "tabs.layout" || setting.id === "tabs.indicators") {
        setReloadTick((tick) => tick + 1);
      }
      setDialogItems(itemsFor("settings", nextRuntime));
      notify(`${setting.title}: ${settingLabel(setting, next)}`);
    } catch (error) {
      notify(`Could not save ${setting.title}: ${errorMessage(error)}`);
    }
  };

  const saveMcpServer = (nameInput: string, server: NonNullable<Config["mcp"]>[string]) => {
    let name: string;
    try {
      name = validateMcpServerName(nameInput);
    } catch (error) {
      notify(errorMessage(error));
      return;
    }
    if (appConfig.mcp?.[name]) {
      notify("An MCP server with this name already exists.");
      return;
    }
    if (busyRef.current) {
      notify("Stop the active run before adding MCP servers.");
      return;
    }
    try {
      const nextRuntime = { ...appConfig, mcp: { ...(appConfig.mcp ?? {}), [name]: server } };
      const global = readGlobalConfigFile();
      const savedMcp = (global.mcp && typeof global.mcp === "object" ? global.mcp : {}) as Record<string, unknown>;
      writeGlobalConfig({ ...global, mcp: { ...savedMcp, [name]: server } });
      setAppConfig(nextRuntime);
      setDialog({ kind: "mcp", query: "", index: 0 });
      setDialogItems(itemsFor("mcp", nextRuntime));
      notify(`Added MCP server ${name}. CodeAgent will reconnect the agent runtime.`);
    } catch (error) {
      notify("Could not save MCP server: " + errorMessage(error));
    }
  };

  const toggleMcpServer = (name: string) => {
    const current = appConfig.mcp?.[name];
    if (!current) {
      notify("MCP server not found: " + name);
      return;
    }
    if (busyRef.current) {
      notify("Stop the active run before changing MCP server state.");
      return;
    }
    const nextServer = { ...current, enabled: current.enabled === false };
    const nextRuntime = { ...appConfig, mcp: { ...(appConfig.mcp ?? {}), [name]: nextServer } };
    try {
      const global = readGlobalConfigFile();
      const savedMcp = (global.mcp && typeof global.mcp === "object" ? global.mcp : {}) as Record<string, unknown>;
      writeGlobalConfig({ ...global, mcp: { ...savedMcp, [name]: nextServer } });
      setAppConfig(nextRuntime);
      setDialogItems(itemsFor("mcp", nextRuntime));
      notify(`MCP ${name}: ${nextServer.enabled ? "enabled" : "disabled"}`);
    } catch (error) {
      notify(`Could not update MCP ${name}: ${errorMessage(error)}`);
    }
  };

  const connectProvider = async (provider: string, key: string) => {
    if (!key.trim()) {
      notify("API key cannot be empty.");
      return;
    }

    let saved = false;
    try {
      saveCredential(provider, key);
      saved = true;
      providers.refresh(provider);
      setAppConfig({ ...appConfig });

      const source = credentialSource({
        provider,
        providerConfig: providers.providerConfigFor(provider),
        builtinEnv: providers.builtinFor(provider)?.env,
      });
      if (source?.startsWith("env:")) {
        notify(`Checking ${provider}; ${source.slice(4)} overrides the key saved in CodeAgent.`);
      } else {
        notify(`Checking ${provider} credentials and fetching its model list…`);
      }

      const models = await providers.listModels(provider, { refresh: true, timeoutMs: 15_000 });
      const next = { kind: "models" as const, query: "", index: 0 };
      dialogRef.current = next;
      setDialog(next);
      setDialogItems(models.map((id) => ({
        value: `${provider}/${id}`,
        label: `${provider}/${id}`,
        hint: `${provider} · ${`${provider}/${id}` === modelRef.current ? "current" : "select to use"}`,
      })));
      if (models.length) {
        notify(`Connected ${provider}: ${models.length} models loaded. Select one to use it.`);
      } else {
        notify(`${provider} accepted the connection but returned no models from its /models endpoint.`);
      }
    } catch (error) {
      providers.refresh(provider);
      if (saved) setAppConfig({ ...appConfig });
      const source = credentialSource({
        provider,
        providerConfig: providers.providerConfigFor(provider),
        builtinEnv: providers.builtinFor(provider)?.env,
      });
      const override = source?.startsWith("env:")
        ? ` ${source.slice(4)} takes precedence over the key saved in CodeAgent.`
        : "";
      const next = { kind: "providers" as const, query: "", index: 0 };
      dialogRef.current = next;
      setDialog(next);
      setDialogItems(itemsFor("providers"));
      notify(saved
        ? `Key saved for ${provider}, but model loading failed: ${errorMessage(error)}.${override}`
        : `Could not save API key: ${errorMessage(error)}`);
    }
  };

  const paletteItems = (): DialogItem[] => [
    { value: "new", label: "New session", hint: "ctrl+x n" },
    { value: "sessions", label: "Switch session", hint: "ctrl+x l" },
    ...(tabs.length > 1 ? [
      { value: "previous-tab", label: "Previous tab", hint: "ctrl+shift+tab" },
      { value: "next-tab", label: "Next tab", hint: "ctrl+tab" },
    ] : []),
    { value: "agent-previous", label: "Previous agent", hint: "shift+tab" },
    { value: "agent-next", label: "Next agent", hint: "tab" },
    ...(busyRef.current ? [{ value: "stop-run", label: "Stop active run", hint: "esc" }] : []),
    { value: "models", label: "Change model", hint: "ctrl+x m" },
    { value: "agents", label: "Change agent", hint: "ctrl+x a" },
    { value: "theme", label: "Change theme", hint: "ctrl+x t" },
    { value: "settings", label: "Settings", hint: "ctrl+," },
    { value: "keybinds", label: "Configure keyboard shortcuts", hint: "/keybinds" },
    { value: "editor", label: "Open prompt in external editor", hint: "ctrl+x e" },
    { value: "mcp", label: "MCP servers", hint: "/mcp" },
    { value: "providers", label: "Providers and API keys", hint: "/providers" },
    { value: "status", label: "View runtime status", hint: "/status" },
    { value: "usage", label: "Usage and estimated cost", hint: "/usage" },
    { value: "timeline", label: "Session timeline", hint: "ctrl+x g" },
    { value: "worktrees", label: "Git worktrees", hint: "/worktrees" },
    { value: "diffs", label: "Review file changes", hint: "/diffs" },
    { value: "init", label: "Generate AGENTS.md", hint: "/init" },
    { value: "undo", label: "Undo last file changes", hint: "ctrl+x u" },
    { value: "redo", label: "Redo file changes", hint: "ctrl+x r" },
    { value: "export", label: "Export conversation", hint: "ctrl+x x" },
    { value: "expand", label: "Toggle full tool output", hint: "ctrl+e" },
    { value: "reasoning", label: "Toggle reasoning display", hint: "ctrl+r" },
    { value: "help", label: "Keyboard shortcuts", hint: "/help" },
    { value: "quit", label: "Quit CodeAgent", hint: "ctrl+c" },
  ];

  const runPaletteAction = (value: string) => {
    switch (value) {
      case "new":
        newTab();
        break;
      case "sessions":
        openDialog("sessions");
        break;
      case "previous-tab":
        switchTo((activeRef.current - 1 + tabsRef.current.length) % tabsRef.current.length);
        setDialog(undefined);
        break;
      case "next-tab":
        switchTo((activeRef.current + 1) % tabsRef.current.length);
        setDialog(undefined);
        break;
      case "agent-previous":
        setDialog(undefined);
        cycleAgent(-1);
        break;
      case "agent-next":
        setDialog(undefined);
        cycleAgent(1);
        break;
      case "stop-run":
        setDialog(undefined);
        cancelRun("Stopped.");
        break;
      case "models":
        openDialog("models");
        break;
      case "agents":
        openDialog("agents");
        break;
      case "theme":
        openDialog("theme");
        break;
      case "settings":
        openDialog("settings");
        break;
      case "keybinds":
        setDialog({ kind: "settings", query: "Keybinds", index: 0 });
        setDialogItems(itemsFor("settings"));
        break;
      case "editor":
        setDialog(undefined);
        void openPromptEditor();
        break;
      case "mcp":
        openDialog("mcp");
        break;
      case "providers":
        openDialog("providers");
        break;
      case "status":
        openDialog("status");
        break;
      case "usage":
        openDialog("usage");
        break;
      case "timeline":
        openDialog("timeline");
        break;
      case "worktrees":
        openDialog("worktrees");
        break;
      case "diffs":
        openDialog("diffs");
        break;
      case "init":
        setDialog(undefined);
        void submitPrompt(INIT_PROMPT);
        break;
      case "undo":
        setDialog(undefined);
        doUndo();
        break;
      case "redo":
        setDialog(undefined);
        doRedo();
        break;
      case "export":
        setDialog(undefined);
        exportConversation("md");
        break;
      case "expand":
        setDialog(undefined);
        setExpanded((entry) => !entry);
        break;
      case "reasoning":
        setDialog(undefined);
        setShowReasoning((entry) => !entry);
        break;
      case "help":
        openDialog("help");
        break;
      case "quit":
        quit();
        break;
      default:
        setDialog(undefined);
    }
  };

  const openModelsDialog = async (providerIds?: string[], refresh = false) => {
    const requestId = ++modelFetchRef.current;
    const next = { kind: "models" as const, query: "", index: 0 };
    dialogRef.current = next;
    setDialog(next);

    const staticItems = itemsFor("models");
    setDialogItems(staticItems);
    const connected = providers.info().filter((entry) => entry.configured || entry.local);
    const targets = providerIds ?? connected.map((entry) => entry.id);

    if (!targets.length) {
      notify("No connected providers. Open Providers from the palette and connect an API key first.");
      return;
    }

    const results = await Promise.all(targets.map(async (providerId) => {
      try {
        const models = await providers.listModels(providerId, { refresh, timeoutMs: 15_000 });
        return { providerId, models, error: undefined as string | undefined };
      } catch (error) {
        return { providerId, models: [] as string[], error: errorMessage(error) };
      }
    }));

    if (requestId !== modelFetchRef.current || dialogRef.current?.kind !== "models") return;

    const known = new Set(staticItems.map((entry) => entry.value));
    const dynamic = results.flatMap(({ providerId, models }) => models.map((id) => ({
      value: `${providerId}/${id}`,
      label: `${providerId}/${id}`,
      hint: `${providerId} · ${`${providerId}/${id}` === modelRef.current ? "current" : "select to use"}`,
    }))).filter((item) => !known.has(item.value));
    setDialogItems([...staticItems, ...dynamic].sort((a, b) => a.value.localeCompare(b.value)));

    const failures = results.filter((entry) => entry.error).map((entry) => `${entry.providerId}: ${entry.error}`);
    if (failures.length) {
      notify(`Could not load models from ${failures.join(" · ")}`);
    } else if (!staticItems.length && !dynamic.length) {
      notify("Connected providers returned no models. Check their /models API endpoint.");
    } else if (dynamic.length) {
      notify(`Loaded ${dynamic.length} models from connected providers.`);
    }
  };

  const openDialog = (kind: DialogKind) => {
    if (kind === "models") {
      void openModelsDialog();
      setCompletion(undefined);
      return;
    }
    modelFetchRef.current++;
    const next = { kind, query: "", index: 0, ...(kind === "theme" ? { category: themeRef.current.name } : {}) };
    dialogRef.current = next;
    setDialog(next);
    setDialogItems(itemsFor(kind));
    setCompletion(undefined);

    if (kind === "worktrees") {
      if (!git.isRepo || !git.root) {
        notify("Open a Git repository to view its worktrees.");
      } else {
        void listWorktrees(git.root).then((worktrees) => {
          if (dialogRef.current?.kind !== "worktrees") return;
          setDialogItems(worktrees.map((worktree) => ({
            value: worktree.path,
            label: worktree.branch ?? "detached HEAD",
            hint: `${worktree.path} · ${worktree.head?.slice(0, 8) ?? ""}`,
          })));
        }).catch((error) => notify("Could not list worktrees: " + errorMessage(error)));
      }
    }


  };

  const switchSession = (id: string) => {
    const existing = tabsRef.current.findIndex((tab) => tab.sessionId === id);
    if (existing >= 0) {
      if (existing === activeRef.current) setDialog(undefined);
      else switchTo(existing);
      return;
    }
    const session = store.getSession(id);
    if (!session) {
      notify("Session not found.");
      return;
    }
    cancelRun();
    if (tabsRef.current.length >= 9) {
      notify("Maximum of 9 tabs.");
      return;
    }
    const next = [...tabsRef.current, { sessionId: id, title: session.title }];
    tabsRef.current = next;
    const index = next.length - 1;
    activeRef.current = index;
    setTabs(next);
    setActiveIndex(index);
    setDialog(undefined);
    loadTab(next[index]!);
  };

  const forkSession = (id: string) => {
    if (busyRef.current) {
      notify("Stop the active run before forking a session.");
      return;
    }
    const original = store.getSession(id);
    if (!original) {
      notify("Session not found.");
      return;
    }
    const fork = store.createSession({
      directory: original.directory,
      title: `Fork: ${original.title}`,
      agent: original.agent,
      model: original.model,
      parentId: original.id,
    });
    for (const message of store.listMessages(id)) {
      store.appendMessage({ ...message, id: "", sessionId: fork.id });
    }
    notify(`Forked session ${original.id.slice(-8)} → ${fork.id.slice(-8)}`);
    switchSession(fork.id);
  };

  const deleteSession = (id: string) => {
    if (busyRef.current) {
      notify("Stop the active run before deleting a session.");
      return;
    }
    const session = store.getSession(id);
    if (!session) {
      notify("Session not found.");
      setDialog(undefined);
      return;
    }
    const tabIndex = tabsRef.current.findIndex((tab) => tab.sessionId === id);
    if (tabIndex === activeRef.current) {
      closeTab();
    } else if (tabIndex >= 0) {
      const next = tabsRef.current.filter((tab) => tab.sessionId !== id);
      const nextActive = Math.max(0, activeRef.current - (tabIndex < activeRef.current ? 1 : 0));
      tabsRef.current = next;
      activeRef.current = nextActive;
      setTabs(next);
      setActiveIndex(nextActive);
    }
    snapshots.removeSession(id);
    store.deleteSession(id);
    notify(`Deleted session: ${session.title}`);
    setDialog(undefined);
  };

  const selectDialogItem = () => {
    const state = dialogRef.current;
    if (!state) return;
    const filtered = filterItems(dialogItems, state.query);
    const item = filtered[state.index];
    if (!item) {
      setDialog(undefined);
      return;
    }
    switch (state.kind) {
      case "sessions":
        setDialog({ kind: "sessionActions", category: item.value, query: "", index: 0 });
        setDialogItems(itemsFor("sessionActions"));
        break;
      case "sessionActions":
        if (!state.category) break;
        if (item.value === "open") switchSession(state.category);
        else if (item.value === "rename") {
          const session = store.getSession(state.category);
          setDialog({ kind: "sessionRename", category: state.category, query: session?.title ?? "", index: 0 });
        } else if (item.value === "fork") forkSession(state.category);
        else if (item.value === "export") {
          exportConversation("md", state.category);
          setDialog(undefined);
        } else if (item.value === "delete") {
          setDialog({ kind: "sessionDeleteConfirm", category: state.category, query: "", index: 0 });
        }
        break;
      case "models":
        applyModel(item.value);
        break;
      case "theme":
        applyTheme(item.value);
        setDialog(undefined);
        break;
      case "agents":
        applyAgent(item.value);
        break;
      case "settings":
        if (item.value.startsWith("keybind:")) {
          const action = item.value.slice("keybind:".length);
          const configured = appConfig.keybinds?.[action];
          const current = action === "leader"
            ? (typeof configured === "string" ? configured : "ctrl+x")
            : configured === false ? "none" : typeof configured === "string" ? configured : KEYBIND_DEFAULTS[action] ?? "";
          setDialog({ kind: "keybindEdit", category: action, query: current, index: 0 });
          setDialogItems([]);
        } else {
          changeSetting(item.value, 1);
        }
        break;
      case "mcp":
        if (item.value === "__add_local__") setDialog({ kind: "mcpAddName", query: "", index: 0 });
        else if (item.value === "__add_remote__") setDialog({ kind: "mcpAddRemoteName", query: "", index: 0 });
        else toggleMcpServer(item.value);
        break;
      case "providers": {
        const selected = providers.info().find((entry) => entry.id === item.value);
        if (selected?.local) {
          void openModelsDialog([item.value], true);
        } else {
          const next = { kind: "providerAuth" as const, category: item.value, query: "", index: 0 };
          dialogRef.current = next;
          setDialog(next);
          setDialogItems([]);
        }
        break;
      }
      case "status":
      case "usage":
        setDialog(undefined);
        break;
      case "timeline":
        setDialog({ kind: "timelineActions", category: item.value, query: "", index: 0 });
        setDialogItems(itemsFor("timelineActions", appConfig, item.value));
        break;
      case "timelineActions": {
        const snapshotId = state.category;
        if (!snapshotId) break;
        try {
          const result = item.value === "undo"
            ? snapshots.undoSnapshot(snapshotId)
            : snapshots.redoSnapshot(snapshotId);
          if (sessionIdRef.current === result.snapshot.sessionId) {
            setMessages(store.listMessages(result.snapshot.sessionId));
            setScrollOffset(0);
          }
          notify(`${item.value === "undo" ? "Undone" : "Redone"} ${result.snapshot.files.length} file(s) from timeline.`);
        } catch (error) {
          notify(errorMessage(error));
        }
        setDialog(undefined);
        break;
      }
      case "worktrees":
        notify("Worktree: " + item.value);
        setDialog(undefined);
        break;
      case "diffs":
        setDialog({ kind: "diffView", category: item.value, query: "", index: 0 });
        setDialogItems([]);
        break;
      case "diffView":
        setDialog(undefined);
        break;
      case "providerAuth":
        if (state.category) void connectProvider(state.category, state.query);
        break;
      case "palette":
        runPaletteAction(item.value);
        break;
      default:
        setDialog(undefined);
    }
  };

  const setDialogIndex = (index: number) => {
    const current = dialogRef.current;
    if (!current || current.index === index) return;
    const next = { ...current, index };
    dialogRef.current = next;
    setDialog(next);
  };

  const selectDialogItemAt = (index: number) => {
    setDialogIndex(index);
    selectDialogItem();
  };

  const computeCompletion = (): CompletionState | undefined => {
    const value = inputRef.current;
    const at = cursorRef.current;
    const before = value.slice(0, at);
    const mention = /(^|\s)(@[^\s]*)$/.exec(before);
    if (mention) {
      const token = mention[2] ?? "";
      const query = token.slice(1).toLowerCase();
      if (!filesRef.current) {
        filesRef.current = walkFiles(directory, { maxFiles: 3000 });
      }
      const items = (filesRef.current ?? [])
        .map((file) => `@${file.relative}`)
        .filter((entry) => entry.toLowerCase().includes(query))
        .slice(0, 60);
      if (!items.length) return undefined;
      return { start: at - token.length, end: at, items, index: 0, kind: "file" };
    }
    if (value.startsWith("/") && !before.includes(" ")) {
      const all = [
        ...SLASH_COMMANDS,
        ...fileCommands.map((command) => ({
          name: `/${command.name}`,
          hint: command.description ?? "project command",
        })),
      ];
      const items = [...new Set(all.filter((command) => command.name.startsWith(before)).map((command) => command.name))];
      if (!items.length) return undefined;
      return { start: 0, end: before.length, items, index: 0, kind: "command" };
    }
    return undefined;
  };

  const cycleAgent = (direction: number) => {
    const names = [...agents.values()]
      .filter((agent) => agent.mode !== "subagent" && !agent.hidden)
      .map((agent) => agent.name);
    if (names.length < 2) return;
    const current = names.indexOf(agentRef.current);
    const next = names[(current + direction + names.length) % names.length];
    if (next) applyAgent(next);
  };

  const acceptCompletion = () => {
    let state = completion;
    if (!state) {
      state = computeCompletion();
      if (!state) {
        cycleAgent(1);
        return;
      }
      setCompletion(state);
    } else {
      state = { ...state, index: (state.index + 1) % Math.max(1, state.items.length) };
      setCompletion(state);
    }
    const item = state.items[state.index];
    if (!item) return;
    const value = inputRef.current;
    const next = `${value.slice(0, state.start)}${item}${value.slice(state.end)}`;
    setInput(next);
    inputRef.current = next;
    const position = state.start + item.length;
    setCursor(position);
    cursorRef.current = position;
    setCompletion({ ...state, end: position });
  };

  // ---- runtime wiring -------------------------------------------------------

  useEffect(() => {
    let disposed = false;
    let runtime: AgentRuntime | undefined;
    const ask: AskHandler = (request) =>
      new Promise<PermissionAnswer>((resolve) => {
        permissionQueueRef.current.push({ request, resolve });
        const first = permissionQueueRef.current[0];
        if (first) {
          setPermissionChoice(0);
          setPermission(first.request);
        }
      });

    setRuntimeReady(false);
    AgentRuntime.create({
      config: appConfig,
      directory,
      store,
      snapshots,
      providers,
      ask,
      autoApprove: appConfig.session?.permissions === "autoaccept",
      onEvent: (event) => eventRef.current(event),
    })
      .then((instance) => {
        if (disposed) {
          void instance.close({ store: false });
          return;
        }
        runtime = instance;
        runtimeRef.current = instance;
        setRuntimeReady(true);
      })
      .catch((error) => {
        if (disposed) return;
        setRuntimeReady(true);
        setErrorText(`Failed to start agent runtime: ${errorMessage(error)}`);
      });

    return () => {
      disposed = true;
      for (const entry of permissionQueueRef.current.splice(0)) entry.resolve("deny");
      setPermission(undefined);
      controllerRef.current?.abort();
      if (runtime) void runtime.close({ store: false });
      runtimeRef.current = undefined;
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    };
  }, [appConfig, directory, store, snapshots, providers]);

  const handleEvent = (event: AgentEvent) => {
    if (event.type === "session.created") {
      if (!event.session.parentId && !sessionIdRef.current) {
        bindSession(event.sessionId, event.session.title);
        sessionIdRef.current = event.sessionId;
      }
      return;
    }
    if (event.type === "session.updated") {
      if (event.sessionId === sessionIdRef.current) {
        setTabs((prev) =>
          prev.map((tab, index) =>
            index === activeRef.current ? { ...tab, title: event.session.title } : tab,
          ),
        );
      }
      return;
    }
    if (event.type === "todo.updated") {
      if (event.sessionId === sessionIdRef.current) setTodos(event.todo);
      return;
    }
    if (event.type === "error") {
      if (event.sessionId === sessionIdRef.current) setErrorText(event.error);
      return;
    }
    if (event.type === "idle") {
      if (event.sessionId === sessionIdRef.current) {
        setBusy(false);
        busyRef.current = false;
      }
      return;
    }
    if (event.sessionId !== sessionIdRef.current) return;

    if (event.type === "message.started" || event.type === "message.completed") {
      pendingRef.current.push(event);
      if (event.type === "message.completed") setReloadTick((tick) => tick + 1);
      return;
    }
    pendingRef.current.push(event);
  };
  eventRef.current = handleEvent;

  const flush = () => {
    const events = pendingRef.current;
    if (!events.length) return;
    pendingRef.current = [];
    setMessages((prev) => events.reduce((next, event) => applyAgentEvent(next, event), prev));
  };
  flushRef.current = flush;

  useEffect(() => {
    const timer = setInterval(() => flushRef.current(), 50);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!reloadTick) return;
    const id = sessionIdRef.current;
    if (id) {
      flushRef.current();
      setMessages(store.listMessages(id));
      const stored = store.getSession(id);
      if (stored) {
        setTodos(stored.todo ?? []);
        setTabs((prev) =>
          prev.map((tab, index) =>
            index === activeRef.current ? { ...tab, title: stored.title } : tab,
          ),
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadTick]);

  useEffect(() => {
    if (!busy || appConfig.animations === false) return;
    const timer = setInterval(() => {
      setSpinnerFrame((frame) => (frame + 1) % SPINNER.length);
      setClock((tick) => tick + 1);
    }, 120);
    return () => clearInterval(timer);
  }, [busy, appConfig.animations]);

  useEffect(() => {
    if (appConfig.terminal?.title === false) return;
    const sessionTitle = tabs[activeIndex]?.title ?? "New session";
    const project = shortPath(directory);
    process.stdout.write(`\x1b]0;CodeAgent · ${project} · ${sessionTitle}\x07`);
    return () => {
      process.stdout.write(`\x1b]0;CodeAgent\x07`);
    };
  }, [appConfig.terminal?.title, directory, tabs, activeIndex]);

  // ---- input ---------------------------------------------------------------

  const wrapped = wrappedInputLines(input, cursor, Math.max(1, columns - 6));
  const promptLines = Math.max(1, Math.min(4, wrapped.lines.length));
  const tabsVisible = appConfig.tabs?.mode === "on" || (appConfig.tabs?.mode !== "off" && tabs.length > 1);
  const tabsVertical = appConfig.tabs?.layout === "vertical";
  const layout = (() => {
    const headerH = 1;
    const tabsH = !tabsVisible ? 0 : tabsVertical ? Math.min(tabs.length, 4) : 1;
    const promptH = promptLines + 2;
    const todoH = todos.length ? Math.min(todos.length, 4) + 1 : 0;
    const completionH = completion ? Math.min(completion.items.length, 5) + 1 : 0;
    const permissionH = permission ? 9 : 0;
    const statusH = 1;
    const footerH = 1;
    // Reserve the transcript's minimum height before sizing dialogs. The
    // previous rows - 7 cap ignored tabs, task lists, completions and
    // permission prompts, so the children could exceed the terminal height.
    const fixedH = headerH + tabsH + promptH + todoH + completionH + permissionH + statusH + footerH;
    const desiredDialogH = dialog
      ? dialog.kind === "settings"
        ? Math.max(18, Math.floor(rows * 0.72))
        : ["providerAuth", "sessionRename", "sessionDeleteConfirm", "mcpAddName", "mcpAddCommand", "mcpAddRemoteName", "mcpAddRemoteUrl"].includes(dialog.kind)
          ? 9
          : 14
      : 0;
    const dialogH = dialog ? Math.min(desiredDialogH, Math.max(0, rows - fixedH - 3)) : 0;
    const transcriptH = Math.max(3, rows - fixedH - dialogH);
    return { headerH, tabsH, promptH, todoH, completionH, permissionH, dialogH, statusH, footerH, transcriptH };
  })();
  transcriptHeightRef.current = layout.transcriptH;

  const scrollBy = (delta: number) => {
    setScrollOffset((offset) => Math.max(0, offset + delta));
  };

  const handleDialogKey = (typed: string, key: Parameters<Parameters<typeof useInput>[0]>[1]) => {
    const state = dialogRef.current;
    if (!state) return;
    if (
      state.kind === "mcpAddName" ||
      state.kind === "mcpAddCommand" ||
      state.kind === "mcpAddRemoteName" ||
      state.kind === "mcpAddRemoteUrl"
    ) {
      if (key.escape) {
        setDialog({ kind: "mcp", query: "", index: 0 });
        setDialogItems(itemsFor("mcp"));
        return;
      }
      if (key.return) {
        if (state.kind === "mcpAddName" || state.kind === "mcpAddRemoteName") {
          try {
            const name = validateMcpServerName(state.query);
            if (appConfig.mcp?.[name]) {
              notify("An MCP server with this name already exists.");
              return;
            }
            setDialog({
              kind: state.kind === "mcpAddName" ? "mcpAddCommand" : "mcpAddRemoteUrl",
              category: name,
              query: "",
              index: 0,
            });
          } catch (error) {
            notify(errorMessage(error));
          }
          return;
        }
        if (state.kind === "mcpAddCommand") {
          try {
            const command = parseCommandLine(state.query);
            if (state.category) saveMcpServer(state.category, { type: "local", command, enabled: true });
          } catch (error) {
            notify(errorMessage(error));
          }
          return;
        }
        if (state.kind === "mcpAddRemoteUrl") {
          try {
            const url = new URL(state.query.trim());
            if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("MCP URL must use HTTP or HTTPS.");
            if (state.category) saveMcpServer(state.category, { type: "remote", url: url.toString(), enabled: true });
          } catch (error) {
            notify(errorMessage(error));
          }
          return;
        }
      }
      if (key.backspace || key.delete) {
        setDialog({ ...state, query: state.query.slice(0, -1) });
        return;
      }
      if (!key.ctrl && !key.meta && typed) setDialog({ ...state, query: state.query + typed });
      return;
    }
    if (state.kind === "keybindEdit") {
      if (key.escape) {
        setDialog({ kind: "settings", query: "", index: 0 });
        setDialogItems(itemsFor("settings"));
        return;
      }
      if (key.return) {
        if (state.category) saveKeybind(state.category, state.query);
        return;
      }
      if (key.backspace || key.delete) {
        setDialog({ ...state, query: state.query.slice(0, -1) });
        return;
      }
      if (!key.ctrl && !key.meta && typed) setDialog({ ...state, query: state.query + typed });
      return;
    }
    if (state.kind === "providerAuth") {
      if (key.escape) {
        setDialog({ kind: "providers", query: "", index: 0 });
        setDialogItems(itemsFor("providers"));
        return;
      }
      if (key.return) {
        if (state.category) void connectProvider(state.category, state.query);
        return;
      }
      if (key.backspace || key.delete) {
        setDialog({ ...state, query: state.query.slice(0, -1) });
        return;
      }
      if (!key.ctrl && !key.meta && typed) {
        setDialog({ ...state, query: state.query + typed });
      }
      return;
    }
    if (state.kind === "sessionRename") {
      if (key.escape) {
        setDialog({ kind: "sessionActions", category: state.category, query: "", index: 0 });
        setDialogItems(itemsFor("sessionActions"));
        return;
      }
      if (key.return) {
        const title = state.query.trim();
        if (!state.category || !title) {
          notify("Session title cannot be empty.");
          return;
        }
        try {
          store.updateSession(state.category, { title });
          const next = tabsRef.current.map((tab) => tab.sessionId === state.category ? { ...tab, title } : tab);
          tabsRef.current = next;
          setTabs(next);
          setDialog({ kind: "sessionActions", category: state.category, query: "", index: 0 });
          setDialogItems(itemsFor("sessionActions"));
          notify("Session renamed.");
        } catch (error) {
          notify("Could not rename session: " + errorMessage(error));
        }
        return;
      }
      if (key.backspace || key.delete) {
        setDialog({ ...state, query: state.query.slice(0, -1) });
        return;
      }
      if (!key.ctrl && !key.meta && typed) setDialog({ ...state, query: state.query + typed });
      return;
    }
    if (state.kind === "sessionDeleteConfirm") {
      if (key.escape) {
        setDialog({ kind: "sessionActions", category: state.category, query: "", index: 0 });
        setDialogItems(itemsFor("sessionActions"));
        return;
      }
      if (key.return) {
        if (state.query.trim().toLowerCase() === "delete" && state.category) {
          deleteSession(state.category);
        } else {
          notify("Type DELETE exactly, then press Enter to confirm.");
        }
        return;
      }
      if (key.backspace || key.delete) {
        setDialog({ ...state, query: state.query.slice(0, -1) });
        return;
      }
      if (!key.ctrl && !key.meta && typed) setDialog({ ...state, query: state.query + typed });
      return;
    }
    if (key.escape) {
      if (state.kind === "models") modelFetchRef.current++;
      if (state.kind === "theme" && state.category) applyTheme(state.category, false);
      if (state.kind === "sessionActions" && state.category) {
        setDialog({ kind: "sessions", query: "", index: 0 });
        setDialogItems(itemsFor("sessions"));
      } else if (state.kind === "timelineActions") {
        setDialog({ kind: "timeline", query: "", index: 0 });
        setDialogItems(itemsFor("timeline"));
      } else if (state.kind === "diffView") {
        setDialog({ kind: "diffs", query: "", index: 0 });
        setDialogItems(itemsFor("diffs"));
      } else {
        setDialog(undefined);
      }
      return;
    }
    if (state.kind === "settings" && key.ctrl && typed.toLowerCase() === "r") {
      const selected = filterItems(dialogItems, state.query)[state.index];
      if (selected?.value.startsWith("keybind:")) {
        saveKeybind(selected.value.slice("keybind:".length), "");
      } else if (selected) {
        resetSetting(selected.value);
      }
      return;
    }
    if (key.return) {
      selectDialogItem();
      return;
    }
    if (key.upArrow) {
      const nextIndex = Math.max(0, state.index - 1);
      setDialog({ ...state, index: nextIndex });
      if (state.kind === "theme") {
        const selected = filterItems(dialogItems, state.query)[nextIndex];
        if (selected) applyTheme(selected.value, false);
      }
      return;
    }
    if (key.downArrow) {
      const count = filterItems(dialogItems, state.query).length;
      const nextIndex = Math.min(Math.max(0, count - 1), state.index + 1);
      setDialog({ ...state, index: nextIndex });
      if (state.kind === "theme") {
        const selected = filterItems(dialogItems, state.query)[nextIndex];
        if (selected) applyTheme(selected.value, false);
      }
      return;
    }
    if (state.kind === "settings" && (key.leftArrow || key.rightArrow)) {
      const selected = filterItems(dialogItems, state.query)[state.index];
      if (selected) changeSetting(selected.value, key.leftArrow ? -1 : 1);
      return;
    }
    if (key.backspace || key.delete) {
      const query = state.query.slice(0, -1);
      setDialog({ ...state, query, index: 0 });
      if (state.kind === "theme") {
        const selected = filterItems(dialogItems, query)[0];
        applyTheme(selected?.value ?? state.category ?? themeRef.current.name, false);
      }
      return;
    }
    if (!key.ctrl && !key.meta && typed) {
      const query = `${state.query}${typed}`;
      setDialog({ ...state, query, index: 0 });
      if (state.kind === "theme") {
        const selected = filterItems(dialogItems, query)[0];
        if (selected) applyTheme(selected.value, false);
      }
    }
  };

  const answerPermission = (answer: PermissionAnswer) => {
    const entry = permissionQueueRef.current.shift();
    entry?.resolve(answer);
    const next = permissionQueueRef.current[0];
    setPermissionChoice(0);
    setPermission(next?.request);
  };

  useEffect(() => {
    const onSigint = () => ctrlCHandlerRef.current();
    process.on("SIGINT", onSigint);
    return () => {
      process.off("SIGINT", onSigint);
      if (ctrlCTimerRef.current) clearTimeout(ctrlCTimerRef.current);
      ctrlCTimerRef.current = undefined;
    };
  }, []);

  // OpenTUI emits bracketed paste as a separate event, not as keypresses.
  // Route it through the same cursor-aware insertion path as typed text.
  usePaste((text) => {
    if (permission || !text) return;
    const activeDialog = dialogRef.current;
    if (activeDialog) {
      const textDialogs: DialogKind[] = [
        "sessionRename",
        "mcpAddName",
        "mcpAddCommand",
        "mcpAddRemoteName",
        "mcpAddRemoteUrl",
        "providerAuth",
        "keybindEdit",
        "sessionDeleteConfirm",
      ];
      if (textDialogs.includes(activeDialog.kind)) {
        setDialog((current) => current ? { ...current, query: current.query + text } : current);
      }
      return;
    }
    insertText(text);
  });

  useInput((typed, key) => {
    if (key.ctrl && typed.toLowerCase() === "c") {
      const selectedText = renderer.getSelection()?.getSelectedText() ?? "";
      if (selectedText) {
        void clipboard.write(selectedText)
          .then(() => notify("Copied selected text."))
          .catch((error) => notify(`Clipboard copy failed: ${errorMessage(error)}`));
        renderer.clearSelection();
      } else {
        handleCtrlC();
      }
      return;
    }

    if (permission) {
      if (key.upArrow || key.leftArrow) {
        setPermissionChoice((value) => (value + 2) % 3);
      } else if (key.downArrow || key.rightArrow) {
        setPermissionChoice((value) => (value + 1) % 3);
      } else if (key.return) {
        answerPermission(permissionChoice === 0 ? "allow" : permissionChoice === 1 ? "always" : "deny");
      } else if (typed === "y" || typed === "Y") answerPermission("allow");
      else if (typed === "a" || typed === "A") answerPermission("always");
      else if (typed === "n" || typed === "N" || key.escape) answerPermission("deny");
      return;
    }

    if (dialogRef.current) {
      handleDialogKey(typed, key);
      return;
    }

    if (key.escape && busyRef.current) {
      if (stopConfirmRef.current) {
        stopConfirmRef.current = false;
        if (stopConfirmTimerRef.current) clearTimeout(stopConfirmTimerRef.current);
        stopConfirmTimerRef.current = undefined;
        cancelRun("Stopped.");
      } else {
        stopConfirmRef.current = true;
        notify("Press Esc again within 3 seconds to stop the active run. Any other key cancels.");
        if (stopConfirmTimerRef.current) clearTimeout(stopConfirmTimerRef.current);
        stopConfirmTimerRef.current = setTimeout(() => {
          stopConfirmRef.current = false;
          stopConfirmTimerRef.current = undefined;
        }, 3000);
      }
      return;
    }
    if (stopConfirmRef.current) {
      stopConfirmRef.current = false;
      if (stopConfirmTimerRef.current) clearTimeout(stopConfirmTimerRef.current);
      stopConfirmTimerRef.current = undefined;
    }

    if (keybindLeaderMatches(appConfig.keybinds, typed, key)) {
      leaderPendingRef.current = true;
      if (leaderTimerRef.current) clearTimeout(leaderTimerRef.current);
      leaderTimerRef.current = setTimeout(() => { leaderPendingRef.current = false; }, appConfig.leader?.timeout ?? 1000);
      return;
    }
    const leaderPending = leaderPendingRef.current;
    if (leaderPending) {
      leaderPendingRef.current = false;
      if (leaderTimerRef.current) clearTimeout(leaderTimerRef.current);
      leaderTimerRef.current = undefined;
    }

    if (keybindMatches(appConfig.keybinds, "app.exit", typed, key, leaderPending)) {
      if (busyRef.current) cancelRun("Stopped.");
      else if (typed !== "d" || !inputRef.current) quit();
      return;
    }
    if (keybindMatches(appConfig.keybinds, "editor.open", typed, key, leaderPending)) {
      void openPromptEditor();
      return;
    }
    if (keybindMatches(appConfig.keybinds, "command.palette.show", typed, key, leaderPending)) {
      openDialog("palette");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.new", typed, key, leaderPending)) {
      newTab();
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.tab.next", typed, key, leaderPending)) {
      cycleTabs(1);
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.tab.previous", typed, key, leaderPending)) {
      cycleTabs(-1);
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.list", typed, key, leaderPending)) {
      openDialog("sessions");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "open.menu", typed, key, leaderPending)) {
      openDialog("sessions");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "model.list", typed, key, leaderPending)) {
      openDialog("models");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "agent.list", typed, key, leaderPending)) {
      openDialog("agents");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "theme.switch", typed, key, leaderPending)) {
      openDialog("theme");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "settings.open", typed, key, leaderPending)) {
      openDialog("settings");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.timeline", typed, key, leaderPending)) {
      openDialog("timeline");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.export", typed, key, leaderPending)) {
      exportConversation("md");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.undo", typed, key, leaderPending)) {
      doUndo();
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.redo", typed, key, leaderPending)) {
      doRedo();
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.toggle.tool_output", typed, key, leaderPending)) {
      setExpanded((value) => !value);
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.toggle.reasoning", typed, key, leaderPending)) {
      setShowReasoning((value) => !value);
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.tab.close", typed, key, leaderPending)) {
      closeTab();
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.tab.reopen", typed, key, leaderPending)) {
      reopenTab();
      return;
    }
    if (keybindMatches(appConfig.keybinds, "prompt.queue", typed, key, leaderPending)) {
      queuePrompt();
      return;
    }
    if (key.ctrl && /^[1-9]$/.test(typed)) {
      switchTo(Number(typed) - 1);
      return;
    }
    if (key.ctrl && typed === "u") {
      scrollBy(appConfig.tui?.scrollStep ?? Math.max(1, Math.floor(layout.transcriptH / 2)));
      return;
    }
    if (key.ctrl && typed === "j") {
      insertText("\n");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.page.up", typed, key, leaderPending)) {
      scrollBy(appConfig.tui?.scrollStep ?? Math.max(1, Math.floor(layout.transcriptH / 2)));
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.page.down", typed, key, leaderPending)) {
      scrollBy(-(appConfig.tui?.scrollStep ?? Math.max(1, Math.floor(layout.transcriptH / 2))));
      return;
    }
    if (keybindMatches(appConfig.keybinds, "session.interrupt", typed, key, leaderPending)) {
      if (busyRef.current) cancelRun("Stopped.");
      else {
        setInput("");
        inputRef.current = "";
        setCursor(0);
        cursorRef.current = 0;
        setCompletion(undefined);
      }
      return;
    }
    if (key.return) {
      submitInput();
      return;
    }
    if (typed === "\n") {
      insertText("\n");
      return;
    }
    if (keybindMatches(appConfig.keybinds, "agent.cycle.reverse", typed, key, leaderPending)) {
      cycleAgent(-1);
      return;
    }
    if (keybindMatches(appConfig.keybinds, "agent.cycle", typed, key, leaderPending)) {
      // acceptCompletion computes candidates on the first Tab press; when the
      // current input has no completion candidates it falls back to cycling agents.
      acceptCompletion();
      return;
    }
    if (key.leftArrow) {
      const next = Math.max(0, cursorRef.current - 1);
      cursorRef.current = next;
      setCursor(next);
      return;
    }
    if (key.rightArrow) {
      const next = Math.min(inputRef.current.length, cursorRef.current + 1);
      cursorRef.current = next;
      setCursor(next);
      return;
    }
    if (key.upArrow) {
      if (!inputRef.current) historyStep(-1);
      return;
    }
    if (key.downArrow) {
      if (historyIndexRef.current !== -1) historyStep(1);
      return;
    }
    if (key.backspace) {
      const position = cursorRef.current;
      if (position === 0) return;
      const next = `${inputRef.current.slice(0, position - 1)}${inputRef.current.slice(position)}`;
      setInput(next);
      inputRef.current = next;
      setCursor(position - 1);
      cursorRef.current = position - 1;
      setCompletion(undefined);
      return;
    }
    if (key.delete) {
      const position = cursorRef.current;
      if (position >= inputRef.current.length) return;
      const next = `${inputRef.current.slice(0, position)}${inputRef.current.slice(position + 1)}`;
      setInput(next);
      inputRef.current = next;
      setCompletion(undefined);
      return;
    }
    if (!key.ctrl && !key.meta && typed) {
      insertText(typed);
    }
  });

  // ---- render --------------------------------------------------------------

  const noColor = process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "";
  const renderTheme: Theme = noColor
    ? {
        ...theme,
        colors: Object.fromEntries(Object.keys(theme.colors).map((key) => [key, undefined])) as unknown as Theme["colors"],
      }
    : theme;
  const colors = renderTheme.colors;
  const showSidebar = appConfig.session?.sidebar !== "hide" && columns >= 120;
  const sidebarWidth = showSidebar ? 27 : 0;
  const showScrollbar = appConfig.session?.scrollbar === true;
  const transcriptWidth = Math.max(1, columns - sidebarWidth - (showSidebar ? 3 : 0) - (showScrollbar ? 3 : 0) - 2);
  const transcriptOptions = {
    width: transcriptWidth,
    theme: renderTheme,
    expanded,
    showReasoning,
    streaming: busy,
    markdown: appConfig.session?.markdown ?? "rendered",
    verbosity: appConfig.session?.verbosity ?? "medium",
    grouping: appConfig.session?.grouping ?? "auto",
    diffStyle: appConfig.diffs?.style ?? "unified",
    diffWrap: appConfig.diffs?.wrap ?? true,
    imagePreview: appConfig.session?.image_preview ?? false,
    tps: appConfig.session?.tps ?? true,
  };
  const transcriptLines: ViewLine[] =
    messages.length > 0
      ? buildTranscript(messages, transcriptOptions)
      : welcomeLines(transcriptWidth, {
          theme: renderTheme,
          directory,
          git,
          model,
          agentName,
          providersConfigured: providers.hasAnyCredential(),
        });
  const slice = sliceTranscript(transcriptLines, layout.transcriptH, scrollOffset);
  const visibleTranscript = slice.lines;
  const aboveLine = slice.above > 0 ? `↑ ${slice.above} more line${slice.above === 1 ? "" : "s"}` : undefined;
  const belowHint = slice.below > 0 ? `↓ ${slice.below} newer` : undefined;

  const activeDiff = dialog?.kind === "diffView" && dialog.category
    ? messages
        .flatMap((message) => message.parts)
        .find((part) => part.type === "tool" && `${(messages.find((message) => message.parts.includes(part))?.id ?? "")}:${part.callId}` === dialog.category && typeof part.metadata?.diff === "string")
    : undefined;
  const activeDiffText = activeDiff?.type === "tool" && typeof activeDiff.metadata?.diff === "string"
    ? activeDiff.metadata.diff
    : "";
  const activeDiffLines = activeDiffText.split("\n");
  const filtered = dialog ? filterItems(dialogItems, dialog.query) : [];
  const dialogTitle =
    dialog?.kind === "sessions"
      ? "Sessions"
      : dialog?.kind === "models"
        ? "Models"
        : dialog?.kind === "theme"
          ? "Themes"
          : dialog?.kind === "agents"
            ? "Agents"
            : dialog?.kind === "settings"
              ? "Settings"
              : dialog?.kind === "keybindEdit"
                ? `Keybinding · ${dialog.category ?? ""}`
              : dialog?.kind === "mcp"
                ? "MCP servers"
                : dialog?.kind === "providers"
                  ? "Providers"
                  : dialog?.kind === "mcpAddName"
                    ? "Add local MCP server · Name"
                    : dialog?.kind === "mcpAddCommand"
                      ? `Add local MCP server · ${dialog.category ?? "Command"}`
                      : dialog?.kind === "mcpAddRemoteName"
                        ? "Add remote MCP server · Name"
                        : dialog?.kind === "mcpAddRemoteUrl"
                          ? `Add remote MCP server · ${dialog.category ?? "URL"}`
                          : dialog?.kind === "providerAuth"
                            ? `Connect ${dialog.category ?? "provider"}`
                    : dialog?.kind === "status"
                      ? "Status"
                      : dialog?.kind === "usage"
                        ? "Usage"
                        : dialog?.kind === "timeline"
                          ? "Timeline"
                          : dialog?.kind === "timelineActions"
                            ? "Checkpoint actions"
                            : dialog?.kind === "worktrees"
                              ? "Git worktrees"
                              : dialog?.kind === "diffs"
                                ? "File changes"
                                : dialog?.kind === "diffView"
                                  ? "Diff viewer"
                                  : dialog?.kind === "sessionActions"
                          ? "Session actions"
                          : dialog?.kind === "sessionRename"
                            ? "Rename session"
                            : dialog?.kind === "sessionDeleteConfirm"
                              ? "Confirm session deletion"
                              : dialog?.kind === "help"
                ? "Keyboard shortcuts"
                : "Commands";
  const dialogRows = Math.max(1, layout.dialogH - (dialog?.kind === "help" ? 3 : dialog?.kind === "settings" ? 5 : ["providerAuth", "mcpAddName", "mcpAddCommand", "mcpAddRemoteName", "mcpAddRemoteUrl"].includes(dialog?.kind ?? "") ? 5 : 4));

  const promptWindowStart = Math.max(
    0,
    Math.min(wrapped.cursorLine, wrapped.lines.length - promptLines),
  );
  const visiblePromptLines = wrapped.lines.slice(promptWindowStart, promptWindowStart + promptLines);
  const cursorInWindow = wrapped.cursorLine - promptWindowStart;

  const busyLabel = `${SPINNER[spinnerFrame % SPINNER.length]} working`;
  const statusLine = busy
    ? `${busyLabel} · ${agentName} · ${elapsedLabel(startedAt)} · esc to stop`
    : status ?? (model ? "ready" : "no model configured — ctrl+k to pick one");
  const statusColor = errorText ? colors.error : busy ? colors.accent : status ? colors.secondary : colors.dim;

  return (
    <Box flexDirection="column" width={columns} height={rows}>
      <Box height={layout.headerH} paddingX={1}>
        <Text wrap="truncate-end">
          <Text color={colors.accent} bold>
            {BRAND.upper}
          </Text>
          <Text color={colors.dim}> {VERSION} </Text>
          <Text color={colors.muted}>{shortPath(directory)}</Text>
          {git.isRepo ? <Text color={colors.dim}> · {git.branch ?? "git"}</Text> : null}
          <Text color={colors.dim}> · </Text>
          <Text color={model ? colors.secondary : colors.warning}>{model ?? "no model"}</Text>
          <Text color={colors.dim}> · </Text>
          <Text color={colors.accent}>{agentName}</Text>
        </Text>
      </Box>

      {tabsVisible ? (
        <Box height={layout.tabsH} paddingX={1} gap={tabsVertical ? 0 : 2} flexDirection={tabsVertical ? "column" : "row"}>
          {tabs.slice(0, tabsVertical ? 4 : 9).map((tab, index) => (
            <Text key={index} color={index === activeIndex ? colors.accent : colors.dim} bold={index === activeIndex} wrap="truncate-end" onMouseUp={() => switchTo(index)}>
              {appConfig.tabs?.indicators === "numbers" ? index + 1 : index === activeIndex ? "●" : "○"} {truncate(tab.title, tabsVertical ? Math.max(12, columns - 8) : 22)}
            </Text>
          ))}
        </Box>
      ) : null}

      <Box flexDirection="row" height={layout.transcriptH} paddingX={1} overflow="hidden" gap={1}>
        {showSidebar ? (
          <Box
            flexDirection="column"
            width={sidebarWidth}
            height={layout.transcriptH}
            borderStyle="single"
            borderColor={colors.border}
            paddingX={1}
            overflow="hidden"
          >
            <Text color={colors.accent} bold>Sessions</Text>
            {store.listSessions({ directory, allDirectories: appConfig.tabs?.scope === "global", limit: 12 }).map((session) => (
              <Text
                key={session.id}
                color={session.id === sessionId ? colors.accent : colors.muted}
                bold={session.id === sessionId}
                wrap="truncate-end"
                onMouseUp={() => switchSession(session.id)}
              >
                {session.id === sessionId ? "› " : "  "}{truncate(session.title, sidebarWidth - 7)}
              </Text>
            ))}
            {store.listSessions({ directory, allDirectories: appConfig.tabs?.scope === "global", limit: 1 }).length === 0 ? (
              <Text color={colors.dim}>No saved sessions</Text>
            ) : null}
            <Text color={colors.dim}>ctrl+o · browse</Text>
          </Box>
        ) : null}
        <Box flexDirection="column" flexGrow={1} height={layout.transcriptH} overflow="hidden">
          {aboveLine ? <Text color={colors.dim}>{aboveLine}</Text> : null}
          {visibleTranscript.slice(0, aboveLine ? layout.transcriptH - 1 : layout.transcriptH).map((line, index) => (
            <Text
              key={index}
              color={line.color}
              dimColor={line.dim}
              bold={line.bold}
              italic={line.italic}
              wrap="truncate-end"
            >
              {line.text || " "}
            </Text>
          ))}
        </Box>
        {showScrollbar ? (
          <Box flexDirection="column" width={1} height={layout.transcriptH}>
            {Array.from({ length: layout.transcriptH }, (_, index) => {
              const maxOffset = Math.max(0, transcriptLines.length - layout.transcriptH);
              const marker = maxOffset === 0
                ? layout.transcriptH - 1
                : Math.round((1 - Math.min(1, scrollOffset / maxOffset)) * (layout.transcriptH - 1));
              return <Text key={index} color={index === marker ? colors.accent : colors.dim}>{index === marker ? "█" : "│"}</Text>;
            })}
          </Box>
        ) : null}
      </Box>

      {todos.length ? (
        <Box flexDirection="column" height={layout.todoH} paddingX={1}>
          <Text color={colors.muted} dimColor>
            Tasks · {todos.filter((todo) => todo.status === "completed").length}/{todos.length}
          </Text>
          {todos.slice(0, 4).map((todo, index) => {
            const icon =
              todo.status === "completed"
                ? "✓"
                : todo.status === "in_progress"
                  ? "●"
                  : todo.status === "cancelled"
                    ? "×"
                    : "○";
            const color =
              todo.status === "completed"
                ? colors.success
                : todo.status === "in_progress"
                  ? colors.accent
                  : todo.status === "cancelled"
                    ? colors.dim
                    : colors.muted;
            return (
              <Text key={index} color={color} wrap="truncate-end">
                {"  "}
                {icon} {todo.content}
              </Text>
            );
          })}
        </Box>
      ) : null}

      {completion ? (
        <Box flexDirection="column" height={layout.completionH} paddingX={1}>
          <Text color={colors.dim}>
            {completion.kind === "file" ? "files — tab cycles, esc closes" : "commands — tab cycles, esc closes"}
          </Text>
          {completion.items.slice(0, 5).map((item, index) => (
            <Text key={index} color={index === completion.index ? colors.accent : colors.muted} wrap="truncate-end">
              {index === completion.index ? "› " : "  "}
              {item}
            </Text>
          ))}
        </Box>
      ) : null}

      {permission ? (
        <Box flexDirection="column" height={layout.permissionH} borderStyle="round" borderColor={colors.warning} paddingX={1}>
          <Text color={colors.warning} bold>
            Permission · {permission.action}
          </Text>
          <Text color={colors.text} wrap="truncate-end">
            {permission.title}
          </Text>
          <Text color={colors.text} wrap="truncate-end">
            Resource: {truncate(permission.resource, columns - 16)}
          </Text>
          {permission.details && permission.details !== permission.resource ? (
            <Text color={colors.muted} wrap="truncate-end">
              Details: {truncate(permission.details, columns - 16)}
            </Text>
          ) : null}
          <Text color={colors.dim} wrap="truncate-end">
            Working directory: {truncate(shortPath(directory), columns - 24)}
          </Text>
          <Text>
            <Text color={colors.success} inverse={permissionChoice === 0}>{permissionChoice === 0 ? "› [y] allow" : "  [y] allow"}</Text>
            <Text color={colors.dim}> · </Text>
            <Text color={colors.accent} inverse={permissionChoice === 1}>{permissionChoice === 1 ? "› [a] always this session" : "  [a] always this session"}</Text>
            <Text color={colors.dim}> · </Text>
            <Text color={colors.error} inverse={permissionChoice === 2}>{permissionChoice === 2 ? "› [n] deny" : "  [n] deny"}</Text>
          </Text>
          <Text color={colors.dim}>Use ←/→ or ↑/↓, then Enter · y/a/n shortcuts</Text>
        </Box>
      ) : null}

      {dialog ? (
        <Box
          flexDirection="column"
          height={layout.dialogH}
          width={dialog.kind === "settings" ? Math.max(1, Math.min(Math.max(1, columns - 2), 112)) : undefined}
          borderStyle="round"
          borderColor={colors.border}
          paddingX={1}
          overflow="hidden"
        >
          <Text color={colors.accent} bold>
            {dialogTitle}
            <Text color={colors.dim}>
              {"  "}
              {dialog.kind === "help"
                ? "esc closes"
                : dialog.kind === "settings"
                  ? "↑↓ navigate · ←→ change · enter edit · ctrl+r reset · type to search · esc close"
                  : dialog.kind === "keybindEdit"
                    ? "type shortcut · enter save · none disable · empty reset · esc cancel"
                  : ["mcpAddName", "mcpAddRemoteName"].includes(dialog.kind)
                    ? "type server name · enter continue · esc cancel"
                    : dialog.kind === "mcpAddCommand"
                      ? "type executable and args · enter save · esc cancel"
                      : dialog.kind === "mcpAddRemoteUrl"
                        ? "type HTTP(S) URL · enter save · esc cancel"
                        : dialog.kind === "providerAuth"
                          ? "type API key · enter save · esc cancel"
                    : dialog.kind === "timelineActions"
                      ? "enter apply · esc back"
                      : dialog.kind === "worktrees"
                        ? "enter inspect path · esc close"
                        : dialog.kind === "sessionRename"
                          ? "edit title · enter save · esc cancel"
                      : dialog.kind === "sessionDeleteConfirm"
                        ? "type DELETE · enter confirm · esc cancel"
                        : "type to filter · enter selects · esc closes"}
            </Text>
          </Text>
          {dialog.kind === "diffView" ? (
            <Box flexDirection="column" paddingX={1} overflow="hidden">
              {activeDiff?.type === "tool" ? (
                <Text color={colors.muted}> {activeDiff.title ?? activeDiff.name} · unified diff</Text>
              ) : (
                <Text color={colors.warning}>Diff is no longer available in this session.</Text>
              )}
              {activeDiffLines.slice(0, Math.max(1, layout.dialogH - 3)).map((line, index) => {
                const color = line.startsWith("+++") || line.startsWith("---")
                  ? colors.dim
                  : line.startsWith("+")
                    ? colors.success
                    : line.startsWith("-")
                      ? colors.error
                      : line.startsWith("@@")
                        ? colors.accent
                        : colors.muted;
                return (
                  <Text key={index} color={color} wrap={appConfig.diffs?.wrap === false ? "truncate-end" : "wrap"}>
                    {line || " "}
                  </Text>
                );
              })}
              {activeDiffLines.length > layout.dialogH - 3 ? (
                <Text color={colors.dim}>Showing first {layout.dialogH - 3} lines · use expanded tool output in the transcript for the full diff.</Text>
              ) : null}
            </Box>
          ) : dialog.kind === "sessionRename" ? (
            <Box flexDirection="column" paddingX={1}>
              <Text color={colors.muted}>New session title</Text>
              <Text color={colors.accent} bold>{dialog.query || "Type a session title…"}</Text>
              <Text color={colors.dim}>The title is saved locally and updated in open tabs.</Text>
            </Box>
          ) : dialog.kind === "sessionDeleteConfirm" ? (
            <Box flexDirection="column" paddingX={1}>
              <Text color={colors.error} bold>Deleting a session removes its conversation and file checkpoints.</Text>
              <Text color={colors.muted}>Type DELETE to confirm: {dialog.query}</Text>
              <Text color={colors.dim}>This cannot be undone. Project files are not deleted.</Text>
            </Box>
          ) : ["mcpAddName", "mcpAddCommand", "mcpAddRemoteName", "mcpAddRemoteUrl"].includes(dialog.kind) ? (
            <Box flexDirection="column" paddingX={1}>
              <Text color={colors.muted}>
                {dialog.kind === "mcpAddName" || dialog.kind === "mcpAddRemoteName"
                  ? "Choose a unique server name."
                  : dialog.kind === "mcpAddCommand"
                    ? "Enter executable and arguments, e.g. npx -y @example/server. Each argument is stored separately; no shell is executed."
                    : "Enter an HTTP(S) MCP endpoint URL."}
              </Text>
              <Text color={colors.accent} bold>{dialog.query || "Type here…"}</Text>
              <Text color={colors.dim}>Configuration is written to CodeAgent's global config file.</Text>
            </Box>
          ) : dialog.kind === "providerAuth" ? (
            <Box flexDirection="column" paddingX={1}>
              <Text color={colors.muted}>API key for {dialog.category}. Input is hidden in this window.</Text>
              <Text color={colors.accent} bold>{dialog.query ? "•".repeat(Math.min(dialog.query.length, 72)) : "Paste or type API key…"}</Text>
              <Text color={colors.dim}>Saved in CodeAgent's protected local auth store. Enter saves the key; Esc cancels.</Text>
            </Box>
          ) : dialog.kind === "keybindEdit" ? (
            <Box flexDirection="column" paddingX={1}>
              <Text color={colors.muted}>Enter a shortcut such as ctrl+shift+p, alt+n, or a leader sequence such as {"<leader>"}q.</Text>
              <Text color={colors.accent} bold>{dialog.query || "Type shortcut… (empty resets to default)"}</Text>
              <Text color={colors.dim}>Use comma-separated alternatives. Type none to disable this action. Changes are saved to the global CodeAgent config.</Text>
            </Box>
          ) : dialog.kind === "help" ? (
            helpLines(columns - 6).slice(0, dialogRows).map((line, index) => (
              <Text key={index} color={colors.muted} wrap="truncate-end">
                {line}
              </Text>
            ))
          ) : dialog.kind === "settings" ? (
            <Box flexDirection="column" flexGrow={1} borderStyle="single" borderColor={colors.border} paddingX={1} overflow="hidden">
              <Text color={colors.dim}>{dialog.query ? `Search: ${dialog.query}` : "Search settings…"}</Text>
              {filtered.slice(
                Math.max(0, Math.min(dialog.index - Math.max(1, dialogRows - 4) + 1, filtered.length - Math.max(1, dialogRows - 4))),
                Math.max(0, Math.min(dialog.index - Math.max(1, dialogRows - 4) + 1, filtered.length - Math.max(1, dialogRows - 4))) + Math.max(1, dialogRows - 4),
              ).map((item, visibleIndex) => {
                const start = Math.max(0, Math.min(dialog.index - Math.max(1, dialogRows - 4) + 1, filtered.length - Math.max(1, dialogRows - 4)));
                const index = start + visibleIndex;
                const category = settingCategory(item.value);
                const previousCategory = index > 0 ? settingCategory(filtered[index - 1]!.value) : undefined;
                return (
                  <React.Fragment key={item.value}>
                    {category !== previousCategory ? (
                      <Text color={colors.accent} bold wrap="truncate-end">
                        {category.toUpperCase()}
                      </Text>
                    ) : null}
                    <Text
                      color={index === dialog.index ? colors.accent : colors.muted}
                      bold={index === dialog.index}
                      wrap="truncate-end"
                      onMouseMove={() => setDialogIndex(index)}
                      onMouseUp={() => selectDialogItemAt(index)}
                    >
                      {index === dialog.index ? "› " : "  "}{item.label}
                      <Text color={index === dialog.index ? colors.secondary : colors.dim}>  {item.hint ?? ""}</Text>
                    </Text>
                  </React.Fragment>
                );
              })}
              {filtered.length === 0 ? <Text color={colors.dim}>No matching settings.</Text> : null}
              {filtered[dialog.index] ? (
                <Box flexDirection="column" borderStyle="single" borderColor={colors.border} paddingX={1}>
                  <Text color={colors.text}>
                    {uiSettings().find((entry) => entry.id === filtered[dialog.index]?.value)?.description
                      ?? (filtered[dialog.index]?.value.startsWith("keybind:")
                        ? `Shortcut for ${filtered[dialog.index]?.value.slice("keybind:".length)}. Select to edit; use <leader> as a prefix for a two-key sequence.`
                        : "")}
                  </Text>
                  <Text color={colors.dim}>←/→ or Enter changes values; select a keybinding to edit it. Ctrl+R restores setting defaults.</Text>
                </Box>
              ) : null}
            </Box>
          ) : (
            <>
              <Text color={colors.dim} wrap="truncate-end">
                {dialog.query ? `filter: ${dialog.query}` : "filter: …"}
              </Text>
              {filtered.slice(
                Math.max(0, Math.min(dialog.index - Math.max(1, dialogRows - 1) + 1, filtered.length - Math.max(1, dialogRows - 1))),
                Math.max(0, Math.min(dialog.index - Math.max(1, dialogRows - 1) + 1, filtered.length - Math.max(1, dialogRows - 1))) + Math.max(1, dialogRows - 1),
              ).map((item, visibleIndex) => {
                const start = Math.max(0, Math.min(dialog.index - Math.max(1, dialogRows - 1) + 1, filtered.length - Math.max(1, dialogRows - 1)));
                const index = start + visibleIndex;
                return (
                  <Text
                    key={`${item.value}-${index}`}
                    color={index === dialog.index ? colors.accent : colors.muted}
                    bold={index === dialog.index}
                    wrap="truncate-end"
                    onMouseMove={() => setDialogIndex(index)}
                    onMouseUp={() => selectDialogItemAt(index)}
                  >
                    {index === dialog.index ? "› " : "  "}
                    {item.label}
                    {item.hint ? <Text color={colors.dim}> — {item.hint}</Text> : null}
                  </Text>
                );
              })}
              {filtered.length === 0 ? (
                <Text color={colors.dim}>  no matches</Text>
              ) : null}
              {dialog.kind === "mcp" && filtered.length === 0 ? (
                <Box flexDirection="column" paddingX={1}>
                  <Text color={colors.warning}>No MCP servers configured.</Text>
                  <Text color={colors.dim}>Select “+ Add local server” or “+ Add remote server” above.</Text>
                </Box>
              ) : null}
              {dialog.kind === "mcp" && filtered.length > 0 ? (
                <Text color={colors.dim}>Enter toggles the selected server. Changes restart the agent runtime.</Text>
              ) : null}
              {dialog.kind === "providers" ? (
                <Text color={colors.dim}>Enter opens the API-key dialog. Keys are stored locally with restricted file permissions.</Text>
              ) : null}
              {dialog.kind === "timeline" && filtered.length === 0 ? (
                <Text color={colors.dim}>No file checkpoints in this session yet. File changes are recorded after an agent run.</Text>
              ) : null}
              {dialog.kind === "timelineActions" && filtered.length > 0 ? (
                <Text color={colors.dim}>Only the newest applicable checkpoint can be restored, preventing older changes from overwriting newer edits.</Text>
              ) : null}
              {dialog.kind === "worktrees" && filtered.length === 0 ? (
                <Text color={colors.dim}>No additional worktrees found, or this repository has no Git worktrees.</Text>
              ) : null}
              {dialog.kind === "worktrees" && filtered.length > 0 ? (
                <Text color={colors.dim}>Worktree paths are read-only here. Create or remove worktrees with ca worktree add/remove.</Text>
              ) : null}
              {dialog.kind === "models" && !providers.configuredModels().length ? (
                <Text color={colors.warning} wrap="truncate-end">
                  {"  "}No models configured. Run `ca auth login &lt;provider&gt;` or add provider.models in config.
                </Text>
              ) : null}
            </>
          )}
        </Box>
      ) : null}

      <Box
        height={layout.promptH}
        borderStyle="round"
        borderColor={dialog ? colors.border : colors.accent}
        paddingX={1}
        flexDirection="column"
      >
        {visiblePromptLines.map((line, index) => (
          <Text key={index} wrap="truncate-end">
            {input.length === 0 && index === 0 ? (
              <>
                <Text inverse> </Text>
                <Text color={colors.dim}>Ask CodeAgent to build, fix or explain… (@ files, / commands, /image)</Text>
              </>
            ) : index === cursorInWindow ? (
              renderCursorLine(line, wrapped.cursorColumn)
            ) : (
              line || " "
            )}
          </Text>
        ))}
      </Box>

      <Box height={layout.statusH} paddingX={1}>
        <Text color={statusColor} wrap="truncate-end">
          {errorText ? `! ${errorText}` : statusLine}
          {attachments.length && appConfig.prompt?.image_preview !== false ? (
            <Text color={colors.accent}>
              {" "}
              · attached: {attachments.map((path) => path.split("/").pop()).join(", ")}
            </Text>
          ) : null}
          {belowHint ? <Text color={colors.dim}> · {belowHint}</Text> : null}
          {queuedCount > 0 ? <Text color={colors.accent}> · {queuedCount} queued</Text> : null}
          {!runtimeReady ? <Text color={colors.warning}> · starting…</Text> : null}
        </Text>
      </Box>

      <Box height={layout.footerH} paddingX={1}>
        <Text color={colors.dim} wrap="truncate-end">
          enter send · ctrl+j newline · tab complete · ctrl+x enter queue · ctrl+p palette · ctrl+o sessions · ctrl+k model · esc stop
        </Text>
      </Box>
    </Box>
  );
}

function renderCursorLine(line: string, column: number): React.ReactNode {
  if (column >= line.length) {
    return (
      <>
        {line}
        <Text inverse> </Text>
      </>
    );
  }
  const char = line[column] ?? " ";
  return (
    <>
      {line.slice(0, column)}
      <Text inverse>{char}</Text>
      {line.slice(column + 1)}
    </>
  );
}

function helpLines(width: number): string[] {
  const rows = [
    "enter          send the prompt",
    "ctrl+j         insert a newline",
    "tab            complete @files and /commands, or cycle agents",
    "shift+tab      cycle agents backwards (when no completion)",
    "ctrl+p         command palette · ctrl+, settings",
    "ctrl+o         sessions  ·  ctrl+n new tab  ·  ctrl+w close tab",
    "ctrl+tab       next tab  ·  ctrl+shift+tab previous  ·  ctrl+shift+t reopen",
    "ctrl+k         models    ·  ctrl+a agents    ·  ctrl+t theme",
    "ctrl+1..9      switch to tab by number",
    "ctrl+x enter   queue prompt while a task is running",
    "ctrl+e         expand or collapse tool output",
    "ctrl+r         show or hide reasoning",
    "pageup/down    scroll the transcript  ·  ctrl+u / ctrl+d half page",
    "up/down        prompt history",
    "esc            stop the running agent, or clear the input",
    "ctrl+c         stop the agent, press again to quit",
  ];
  return rows.map((row) => truncate(row, width));
}

function welcomeLines(
  width: number,
  options: {
    theme: Theme;
    directory: string;
    git: GitInfo;
    model?: string;
    agentName: string;
    providersConfigured: boolean;
  },
): ViewLine[] {
  const { theme, directory, git, model, agentName, providersConfigured } = options;
  const colors = theme.colors;
  const lines: ViewLine[] = [];
  const centered = (text: string) => {
    const visible = Math.min(width, text.length);
    return " ".repeat(Math.max(0, Math.floor((width - visible) / 2))) + text;
  };

  // Compact terminals need a deliberately short welcome state: otherwise the
  // bottom-aligned transcript window hides the brand and the first-run hint.
  if (width < 64) {
    lines.push({ text: BRAND.upper, color: colors.accent, bold: true });
    lines.push({ text: `model · ${model ?? "not configured"}`, color: model ? colors.secondary : colors.warning });
    lines.push({ text: `agent · ${agentName}`, color: colors.muted });
    if (!model) lines.push({ text: "No model configured yet.", color: colors.warning, bold: true });
    lines.push({ text: "Ask CodeAgent to build, fix or explain something.", color: colors.text });
    return lines;
  }

  // The large welcome mark and its supporting copy are centered like the
  // OpenCode start screen while the actual composer remains docked below.
  lines.push({ text: "" });
  lines.push({ text: "" });
  lines.push({ text: "" });
  lines.push({ text: centered(BRAND.upper), color: colors.accent, bold: true });
  for (const row of BRAND.wordmark) {
    lines.push({ text: centered(row.trimEnd()), color: colors.accent, bold: true });
  }
  lines.push({ text: centered(BRAND.tagline), color: colors.muted });
  lines.push({ text: "" });
  lines.push({
    text: centered(`model  ·  ${model ?? "not configured"}  ·  ${agentName}`),
    color: model ? colors.secondary : colors.warning,
  });
  if (!model) {
    lines.push({ text: centered("No model configured yet · press ctrl+k to choose one"), color: colors.warning, bold: true });
    if (!providersConfigured) {
      lines.push({ text: centered("Connect a provider with ca auth login"), color: colors.dim });
    }
  } else {
    lines.push({ text: centered(`project  ·  ${shortPath(directory)}`), color: colors.muted });
  }
  if (git.isRepo) {
    const changed = git.changedFiles?.length ?? 0;
    lines.push({
      text: centered(`git  ·  ${git.branch ?? "detached"}${changed ? ` · ${changed} changed` : ""}`),
      color: colors.muted,
    });
  }
  lines.push({ text: "" });
  lines.push({ text: centered("Ask CodeAgent to build, fix or explain something."), color: colors.text });
  lines.push({ text: centered("Type @ for files · / for commands · ctrl+p for the palette"), color: colors.dim });
  lines.push({ text: centered("CodeAgent edits files, runs commands and verifies its work."), color: colors.dim });
  return lines;
}
