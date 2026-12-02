/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";

export function QueueIndicator(props: { count: number; colors: ThemeColors; onClear(): void }) {
  return (
    <Show when={props.count > 0}>
      <box flexDirection="row" paddingLeft={1} paddingRight={1} gap={2}>
        <text fg={props.colors.accent} wrapMode="none" truncate>Queued prompts: {props.count}</text>
        <text fg={props.colors.error} wrapMode="none" onMouseUp={props.onClear}>[Clear queue]</text>
      </box>
    </Show>
  );
}
