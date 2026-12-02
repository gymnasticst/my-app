import { createSignal } from "solid-js";
import type { Config } from "../../../core/config/schema.js";
import type { GoalState, SessionMessage, TodoItem } from "../../../core/session/model.js";
import type { PromptComposerHandle } from "../components/composer.js";
import type { CompletionState, QueuedPrompt } from "./types.js";
import { getTheme, type Theme } from "../../themes.js";
import { settingValue, uiSettings } from "../../settings.js";
import { SESSION_SIDEBAR_WIDTH } from "../../layout.js";

export interface TuiStateOptions {
  config: Config;
  initialTheme: string;
  initialModel?: string;
  initialAgent: string;
  messages: SessionMessage[];
  todos: TodoItem[];
  initialGoal?: GoalState;
}

/** Creates the reactive state owned by the single active Solid TUI. */
export function createTuiState(options: TuiStateOptions) {
  const readSetting = (id: string) => {
    const setting = uiSettings().find((entry) => entry.id === id);
    return setting ? settingValue(options.config as unknown as Record<string, unknown>, setting) : "";
  };

  const [theme, setTheme] = createSignal<Theme>(getTheme(options.initialTheme));
  const [input, setInput] = createSignal("");
  const [attachments, setAttachments] = createSignal<string[]>([]);
  const [queuedPrompts, setQueuedPrompts] = createSignal<QueuedPrompt[]>([]);
  const [appConfig, setAppConfig] = createSignal(options.config);
  const [showReasoning, setShowReasoning] = createSignal(readSetting("session.thinking") !== "hide");
  const [expanded, setExpanded] = createSignal(readSetting("session.tool_output") === "full");
  const [verbosity, setVerbosity] = createSignal<"low" | "medium" | "high">((readSetting("session.verbosity") || "medium") as "low" | "medium" | "high");
  const [showSidebar, setShowSidebar] = createSignal(readSetting("session.sidebar") !== "hide");
  const [sidebarWidth, setSidebarWidth] = createSignal(options.config.session?.sidebar_width ?? SESSION_SIDEBAR_WIDTH);
  const [showScrollbar, setShowScrollbar] = createSignal(readSetting("session.scrollbar") === "on");
  const [grouping, setGrouping] = createSignal<"auto" | "none">((readSetting("session.grouping") || "auto") as "auto" | "none");
  const [markdown, setMarkdown] = createSignal<"source" | "rendered">((readSetting("session.markdown") || "rendered") as "source" | "rendered");
  const [imagePreview, setImagePreview] = createSignal(readSetting("session.image_preview") === "on");
  const [tps, setTps] = createSignal(readSetting("session.tps") !== "off");
  const [model, setModel] = createSignal(options.initialModel);
  const [agentName, setAgentName] = createSignal(options.initialAgent);
  const [busy, setBusy] = createSignal(false);
  const [activity, setActivity] = createSignal("");
  const [error, setError] = createSignal<string>();
  const [notice, setNotice] = createSignal<string>();
  const [pendingSnapshotId, setPendingSnapshotId] = createSignal<string>();
  const [pendingSnapshotAction, setPendingSnapshotAction] = createSignal<"undo" | "redo">();
  const [pendingDeleteSessionId, setPendingDeleteSessionId] = createSignal<string>();
  const [authProvider, setAuthProvider] = createSignal<string>();
  const [secretInput, setSecretInput] = createSignal("");
  const [messages, setMessages] = createSignal([...options.messages]);
  const [todos, setTodos] = createSignal([...options.todos]);
  const [goal, setGoal] = createSignal<GoalState | undefined>(options.initialGoal);
  const [scrollOffset, setScrollOffset] = createSignal(0);
  const [composer, setComposer] = createSignal<PromptComposerHandle>();
  const [completion, setCompletion] = createSignal<CompletionState>();

  return {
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
  };
}

export type TuiState = ReturnType<typeof createTuiState>;
