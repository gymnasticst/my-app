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
}) {
  return (
    <box flexDirection="row" gap={2}>
      <text fg={props.colors.muted}>
        {props.busy ? props.activity || "Agent is working…" : props.agent + " · " + (props.model ?? "no model")}
      </text>
      <Show when={props.busy}>
        <text fg={props.colors.error} onMouseUp={props.onCancel}>[Stop · Esc]</text>
      </Show>
    </box>
  );
}
