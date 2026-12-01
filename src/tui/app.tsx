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
import { walkFiles } from "../core/tools/path-utils.js";
import { truncate } from "../util/text.js";
import { errorMessage } from "../util/errors.js";
import { INIT_PROMPT } from "../cli/commands/init.js";
import { loadCommands, renderCommand } from "../core/commands/loader.js";
import { loadImage } from "../core/attachments.js";
import { summarizeMessages } from "../core/usage/stats.js";
import { formatUsd } from "../core/usage/pricing.js";
import { listWorktrees, type GitInfo } from "../util/git.js";
import { saveCredential } from "../core/auth/store.js";
import { parseCommandLine, validateMcpServerName } from "./mcp-input.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../core/config/loader.js";
import { uiSettings, settingValue, updateSetting, cycleSetting, settingLabel } from "./settings.js";
import { KEYBIND_DEFAULTS, keybindLabel, keybindLeaderMatches, keybindMatches } from "./keybind.js";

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

interface TabState {
  sessionId?: string;
  title: string;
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
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
    if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = setTimeout(() => setStatus(undefined), 4000);
  };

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
    const next = tabsRef.current.slice();
    next.splice(index, 1);
    if (!next.length) next.push({ title: "new session" });
    tabsRef.current = next;
    const newIndex = Math.min(index, next.length - 1);
    activeRef.current = newIndex;
    setTabs(next);
    setActiveIndex(newIndex);
    loadTab(next[newIndex]!);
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

  const submitPrompt = async (text: string) => {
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
    setCursor(0);
    setCompletion(undefined);
    setErrorText(undefined);
    if (appConfig.session?.submit_scroll !== "keep") setScrollOffset(0);
    setStartedAt(Date.now());
    setBusy(true);
    busyRef.current = true;

    const pendingImages = attachmentsRef.current;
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
        if (appConfig.attention?.sound) process.stdout.write("\\x07");
        if (appConfig.attention?.notifications) {
          process.stdout.write(`\\x1b]9;CodeAgent: ${errorText ? "Run needs attention" : "Task completed"}\\x07`);
        }
      }
    }
  };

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
      setCursor(0);
      setCompletion(undefined);
      runSlash(value);
      return;
    }
    void submitPrompt(value);
  };

  const quit = () => {
    cancelRun();
    exit();
  };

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
      setCursor(draftRef.current.length);
      return;
    }
    if (index < 0) index = 0;
    const value = entries[index] ?? "";
    setHistoryIndex(index);
    historyIndexRef.current = index;
    setInput(value);
    setCursor(value.length);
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
          hint: provider.configured ? `connected · ${provider.credentialSource ?? "configured"}` : "no API key · Enter to connect",
        }));
      case "status": {
        const active = tabs[activeIndex];
        const currentSession = active?.sessionId ? store.getSession(active.sessionId) : undefined;
        const selectedProvider = model?.split("/")[0] ?? "not selected";
        return [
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

  const connectProvider = (provider: string, key: string) => {
    if (!key.trim()) {
      notify("API key cannot be empty.");
      return;
    }
    try {
      saveCredential(provider, key);
      providers.refresh(provider);
      setAppConfig({ ...appConfig });
      setDialog(undefined);
      setDialogItems([]);
      notify(`API key saved for ${provider}. You can now choose its models with ctrl+k.`);
    } catch (error) {
      notify(`Could not save API key: ${errorMessage(error)}`);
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
import { walkFiles } from "../core/tools/path-utils.js";
import { truncate } from "../util/text.js";
import { errorMessage } from "../util/errors.js";
import { INIT_PROMPT } from "../cli/commands/init.js";
import { loadCommands, renderCommand } from "../core/commands/loader.js";
import { loadImage } from "../core/attachments.js";
import { summarizeMessages } from "../core/usage/stats.js";
import { formatUsd } from "../core/usage/pricing.js";
import { listWorktrees, type GitInfo } from "../util/git.js";
import { saveCredential } from "../core/auth/store.js";
import { parseCommandLine, validateMcpServerName } from "./mcp-input.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../core/config/loader.js";
import { uiSettings, settingValue, updateSetting, cycleSetting, settingLabel } from "./settings.js";
import { KEYBIND_DEFAULTS, keybindLabel, keybindLeaderMatches, keybindMatches } from "./keybind.js";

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

interface TabState {
  sessionId?: string;
  title: string;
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
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
    if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = setTimeout(() => setStatus(undefined), 4000);
  };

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
    const next = tabsRef.current.slice();
    next.splice(index, 1);
    if (!next.length) next.push({ title: "new session" });
    tabsRef.current = next;
    const newIndex = Math.min(index, next.length - 1);
    activeRef.current = newIndex;
    setTabs(next);
    setActiveIndex(newIndex);
    loadTab(next[newIndex]!);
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

  const submitPrompt = async (text: string) => {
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
    setCursor(0);
    setCompletion(undefined);
    setErrorText(undefined);
    if (appConfig.session?.submit_scroll !== "keep") setScrollOffset(0);
    setStartedAt(Date.now());
    setBusy(true);
    busyRef.current = true;

    const pendingImages = attachmentsRef.current;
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
        if (appConfig.attention?.sound) process.stdout.write("\\x07");
        if (appConfig.attention?.notifications) {
          process.stdout.write(`\\x1b]9;CodeAgent: ${errorText ? "Run needs attention" : "Task completed"}\\x07`);
        }
      }
    }
  };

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
import { walkFiles } from "../core/tools/path-utils.js";
import { truncate } from "../util/text.js";
import { errorMessage } from "../util/errors.js";
import { INIT_PROMPT } from "../cli/commands/init.js";
import { loadCommands, renderCommand } from "../core/commands/loader.js";
import { loadImage } from "../core/attachments.js";
import { summarizeMessages } from "../core/usage/stats.js";
import { formatUsd } from "../core/usage/pricing.js";
import { listWorktrees, type GitInfo } from "../util/git.js";
import { saveCredential } from "../core/auth/store.js";
import { parseCommandLine, validateMcpServerName } from "./mcp-input.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../core/config/loader.js";
import { uiSettings, settingValue, updateSetting, cycleSetting, settingLabel } from "./settings.js";
import { KEYBIND_DEFAULTS, keybindLabel, keybindLeaderMatches, keybindMatches } from "./keybind.js";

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

interface TabState {
  sessionId?: string;
  title: string;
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
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
    if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = setTimeout(() => setStatus(undefined), 4000);
  };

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
    const next = tabsRef.current.slice();
    next.splice(index, 1);
    if (!next.length) next.push({ title: "new session" });
    tabsRef.current = next;
    const newIndex = Math.min(index, next.length - 1);
    activeRef.current = newIndex;
    setTabs(next);
    setActiveIndex(newIndex);
    loadTab(next[newIndex]!);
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

  const submitPrompt = async (text: string) => {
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
    setCursor(0);
    setCompletion(undefined);
    setErrorText(undefined);
    if (appConfig.session?.submit_scroll !== "keep") setScrollOffset(0);
    setStartedAt(Date.now());
    setBusy(true);
    busyRef.current = true;

    const pendingImages = attachmentsRef.current;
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
        if (appConfig.attention?.sound) process.stdout.write("\\x07");
        if (appConfig.attention?.notifications) {
          process.stdout.write(`\\x1b]9;CodeAgent: ${errorText ? "Run needs attention" : "Task completed"}\\x07`);
        }
      }
    }
  };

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
      case "keybinds":
        setDialog({ kind: "settings", query: "Keybinds", index: 0 });
        setDialogItems(itemsFor("settings"));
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
      setCursor(0);
      setCompletion(undefined);
      runSlash(value);
      return;
    }
    void submitPrompt(value);
  };

  const quit = () => {
    cancelRun();
    exit();
  };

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
      setCursor(draftRef.current.length);
      return;
    }
    if (index < 0) index = 0;
    const value = entries[index] ?? "";
    setHistoryIndex(index);
    historyIndexRef.current = index;
    setInput(value);
    setCursor(value.length);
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
          hint: provider.configured ? `connected · ${provider.credentialSource ?? "configured"}` : "no API key · Enter to connect",
        }));
      case "status": {
        const active = tabs[activeIndex];
        const currentSession = active?.sessionId ? store.getSession(active.sessionId) : undefined;
        const selectedProvider = model?.split("/")[0] ?? "not selected";
        return [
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

  const connectProvider = (provider: string, key: string) => {
    if (!key.trim()) {
      notify("API key cannot be empty.");
      return;
    }
    try {
      saveCredential(provider, key);
      providers.refresh(provider);
      setAppConfig({ ...appConfig });
      setDialog(undefined);
      setDialogItems([]);
      notify(`API key saved for ${provider}. You can now choose its models with ctrl+k.`);
    } catch (error) {
      notify(`Could not save API key: ${errorMessage(error)}`);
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
import { walkFiles } from "../core/tools/path-utils.js";
import { truncate } from "../util/text.js";
import { errorMessage } from "../util/errors.js";
import { INIT_PROMPT } from "../cli/commands/init.js";
import { loadCommands, renderCommand } from "../core/commands/loader.js";
import { loadImage } from "../core/attachments.js";
import { summarizeMessages } from "../core/usage/stats.js";
import { formatUsd } from "../core/usage/pricing.js";
import { listWorktrees, type GitInfo } from "../util/git.js";
import { saveCredential } from "../core/auth/store.js";
import { parseCommandLine, validateMcpServerName } from "./mcp-input.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../core/config/loader.js";
import { uiSettings, settingValue, updateSetting, cycleSetting, settingLabel } from "./settings.js";
import { KEYBIND_DEFAULTS, keybindLabel, keybindLeaderMatches, keybindMatches } from "./keybind.js";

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

interface TabState {
  sessionId?: string;
  title: string;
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
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
    if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = setTimeout(() => setStatus(undefined), 4000);
  };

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
    const next = tabsRef.current.slice();
    next.splice(index, 1);
    if (!next.length) next.push({ title: "new session" });
    tabsRef.current = next;
    const newIndex = Math.min(index, next.length - 1);
    activeRef.current = newIndex;
    setTabs(next);
    setActiveIndex(newIndex);
    loadTab(next[newIndex]!);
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

  const submitPrompt = async (text: string) => {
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
    setCursor(0);
    setCompletion(undefined);
    setErrorText(undefined);
    if (appConfig.session?.submit_scroll !== "keep") setScrollOffset(0);
    setStartedAt(Date.now());
    setBusy(true);
    busyRef.current = true;

    const pendingImages = attachmentsRef.current;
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
        if (appConfig.attention?.sound) process.stdout.write("\\x07");
        if (appConfig.attention?.notifications) {
          process.stdout.write(`\\x1b]9;CodeAgent: ${errorText ? "Run needs attention" : "Task completed"}\\x07`);
        }
      }
    }
  };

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
      setCursor(0);
      setCompletion(undefined);
      runSlash(value);
      return;
    }
    void submitPrompt(value);
  };

  const quit = () => {
    cancelRun();
    exit();
  };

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
      setCursor(draftRef.current.length);
      return;
    }
    if (index < 0) index = 0;
    const value = entries[index] ?? "";
    setHistoryIndex(index);
    historyIndexRef.current = index;
    setInput(value);
    setCursor(value.length);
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
          hint: provider.configured ? `connected · ${provider.credentialSource ?? "configured"}` : "no API key · Enter to connect",
        }));
      case "status": {
        const active = tabs[activeIndex];
        const currentSession = active?.sessionId ? store.getSession(active.sessionId) : undefined;
        const selectedProvider = model?.split("/")[0] ?? "not selected";
        return [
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

  const connectProvider = (provider: string, key: string) => {
    if (!key.trim()) {
      notify("API key cannot be empty.");
      return;
    }
    try {
      saveCredential(provider, key);
      providers.refresh(provider);
      setAppConfig({ ...appConfig });
      setDialog(undefined);
      setDialogItems([]);
      notify(`API key saved for ${provider}. You can now choose its models with ctrl+k.`);
    } catch (error) {
      notify(`Could not save API key: ${errorMessage(error)}`);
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
