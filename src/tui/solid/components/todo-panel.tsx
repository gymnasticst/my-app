/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import type { TodoItem } from "../../../core/session/model.js";
import type { ThemeColors } from "../../themes.js";

export function TodoPanel(props: { items: TodoItem[]; colors: ThemeColors }) {
  return (
    <Show when={props.items.length > 0}>
      <box flexDirection="column" height={Math.min(props.items.length, 4) + 1} paddingLeft={1} paddingRight={1}>
        <text fg={props.colors.dim} wrapMode="none">Tasks</text>
        <For each={props.items.slice(0, 4)}>
          {(todo) => (
            <text
              fg={todo.status === "completed" ? props.colors.dim : todo.status === "in_progress" ? props.colors.accent : props.colors.text}
              wrapMode="none"
              truncate
            >
              {todo.status === "completed" ? "✓ " : todo.status === "in_progress" ? "› " : "· "}{todo.content}
            </text>
          )}
        </For>
      </box>
    </Show>
  );
}
