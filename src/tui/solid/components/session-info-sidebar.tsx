/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import type { GoalState, Session, SessionMessage, TodoItem } from "../../../core/session/model.js";
import type { ThemeColors } from "../../themes.js";

function compact(value: number): string {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + "m";
  if (value >= 1_000) return (value / 1_000).toFixed(1) + "k";
  return String(value);
}

/** Session-scoped context sidebar: identity, goal, progress and actual model usage. */
export function SessionInfoSidebar(props: {
  width: number;
  height: number;
  activeSession?: Session;
  messages: readonly SessionMessage[];
  todos: readonly TodoItem[];
  goal?: GoalState;
  busy: boolean;
  colors: ThemeColors;
}) {
  const usage = () => props.messages.reduce(
    (total, message) => ({
      input: total.input + (message.usage?.input ?? 0),
      output: total.output + (message.usage?.output ?? 0),
      cacheRead: total.cacheRead + (message.usage?.cacheRead ?? 0),
      cacheWrite: total.cacheWrite + (message.usage?.cacheWrite ?? 0),
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  );
  const tools = () => props.messages.reduce(
    (count, message) => count + message.parts.filter((part) => part.type === "tool").length,
    0,
  );
  const completed = () => props.todos.filter((item) => item.status === "completed").length;
  const title = () => props.activeSession?.title ?? "New session";
  const timestamp = (value?: number) => value ? new Date(value).toLocaleString() : "—";

  return (
    <box
      flexDirection="column"
      width={props.width}
      height={props.height}
      borderStyle="single"
      borderColor={props.colors.border}
      paddingLeft={1}
      paddingRight={1}
      overflow="hidden"
    >
      <scrollbox
        flexGrow={1}
        minHeight={0}
        scrollY
        verticalScrollbarOptions={{ visible: true }}
        contentOptions={{ layoutMode: "list" }}
      >
        <box flexDirection="column" gap={1} paddingRight={1}>
          <text fg={props.colors.accent} attributes={1} wrapMode="none">SESSION</text>
          <text fg={props.colors.text} attributes={1} wrapMode="word">{title()}</text>
          <text fg={props.colors.dim} wrapMode="none" truncate>{props.activeSession?.id.slice(0, 18) ?? "Not persisted"}</text>
          <text fg={props.busy ? props.colors.accent : props.colors.muted} wrapMode="none">{props.busy ? "● Running" : "○ Idle"}</text>

          <text fg={props.colors.accent} attributes={1} wrapMode="none">CONTEXT</text>
          <text fg={props.colors.muted} wrapMode="none" truncate>Agent · {props.activeSession?.agent ?? "build"}</text>
          <text fg={props.colors.muted} wrapMode="word">Model · {props.activeSession?.model ?? "not selected"}</text>
          <text fg={props.colors.dim} wrapMode="word">{props.activeSession?.directory ?? "Project directory unavailable"}</text>

          <Show when={props.goal}>
            {(goal) => (
              <>
                <text fg={props.colors.accent} attributes={1} wrapMode="none">GOAL · {goal().status.toUpperCase()}</text>
                <text fg={props.colors.text} wrapMode="word">{goal().objective}</text>
              </>
            )}
          </Show>

          <Show when={props.todos.length > 0}>
            <text fg={props.colors.accent} attributes={1} wrapMode="none">TASKS · {completed()}/{props.todos.length}</text>
            <For each={props.todos.slice(0, 8)}>
              {(item) => (
                <text fg={item.status === "completed" ? props.colors.dim : item.status === "in_progress" ? props.colors.accent : props.colors.muted} wrapMode="word">
                  {item.status === "completed" ? "✓ " : item.status === "in_progress" ? "› " : "· "}{item.content}
                </text>
              )}
            </For>
            <Show when={props.todos.length > 8}>
              <text fg={props.colors.dim} wrapMode="none">+{props.todos.length - 8} more tasks</text>
            </Show>
          </Show>

          <text fg={props.colors.accent} attributes={1} wrapMode="none">ACTIVITY</text>
          <text fg={props.colors.muted} wrapMode="none">Messages · {props.messages.length}</text>
          <text fg={props.colors.muted} wrapMode="none">Tool calls · {tools()}</text>
          <text fg={props.colors.muted} wrapMode="none">Input tokens · {compact(usage().input)}</text>
          <text fg={props.colors.muted} wrapMode="none">Output tokens · {compact(usage().output)}</text>
          <Show when={usage().cacheRead > 0}>
            <text fg={props.colors.dim} wrapMode="none">Cache read · {compact(usage().cacheRead)}</text>
          </Show>
          <Show when={usage().cacheWrite > 0}>
            <text fg={props.colors.dim} wrapMode="none">Cache write · {compact(usage().cacheWrite)}</text>
          </Show>

          <text fg={props.colors.accent} attributes={1} wrapMode="none">TIMESTAMPS</text>
          <text fg={props.colors.dim} wrapMode="word">Created · {timestamp(props.activeSession?.createdAt)}</text>
          <text fg={props.colors.dim} wrapMode="word">Updated · {timestamp(props.activeSession?.updatedAt)}</text>
        </box>
      </scrollbox>
      <text fg={props.colors.dim} wrapMode="none">Ctrl+O · sessions</text>
    </box>
  );
}
