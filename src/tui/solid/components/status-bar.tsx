/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";
import type { GoalState } from "../../../core/session/model.js";

export function StatusBar(props: {
  busy: boolean;
  shellMode?: boolean;
  activity: string;
  agent: string;
  model?: string;
  goal?: GoalState;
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
          <Show when={props.shellMode} fallback={<box flexDirection="row" gap={1}>
            <text fg={props.colors.muted} onMouseUp={props.onSelectAgent}>{props.agent}</text>
            <text fg={props.colors.dim}>·</text>
            <text fg={props.colors.muted} onMouseUp={props.onSelectModel}>{props.model ?? "Select model"}</text>
          </box>}>
            <text fg={props.colors.accent}>Shell</text>
          </Show>
        }
      >
        <text fg={props.colors.muted}>{props.activity || "Agent is working…"}</text>
        <text fg={props.colors.error} onMouseUp={props.onCancel}>[Stop · Esc]</text>
      </Show>
      <Show when={props.goal}>
        {(goal) => <text fg={goal().status === "complete" ? props.colors.success : goal().status === "paused" ? props.colors.warning : props.colors.accent} wrapMode="none" truncate>◎ {goal().status} · {goal().objective}</text>}
      </Show>
    </box>
  );
}
