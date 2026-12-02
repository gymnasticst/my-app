/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";

export function StatusBar(props: {
  busy: boolean;
  activity: string;
  agent: string;
  model?: string;
  colors: ThemeColors;
  onCancel(): void;
  onSelectAgent(): void;
  onSelectModel(): void;
}) {
  return (
    <box flexDirection="row" gap={2}>
      <Show
        when={props.busy}
        fallback={
          <box flexDirection="row" gap={1}>
            <text fg={props.colors.muted} onMouseUp={props.onSelectAgent}>{props.agent}</text>
            <text fg={props.colors.dim}>·</text>
            <text fg={props.colors.muted} onMouseUp={props.onSelectModel}>{props.model ?? "Select model"}</text>
          </box>
        }
      >
        <text fg={props.colors.muted}>{props.activity || "Agent is working…"}</text>
        <text fg={props.colors.error} onMouseUp={props.onCancel}>[Stop · Esc]</text>
      </Show>
    </box>
  );
}
