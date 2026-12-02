/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";

export function ProviderAuthPrompt(props: {
  active: boolean;
  provider?: string;
  secretLength: number;
  colors: ThemeColors;
}) {
  return (
    <Show when={props.active}>
      <box borderStyle="rounded" borderColor={props.colors.accent} paddingLeft={1} paddingRight={1} height={4} flexDirection="column">
        <text fg={props.colors.accent}>API key · {props.provider ?? "provider"}</text>
        <text fg={props.colors.text}>{"•".repeat(props.secretLength)}▌</text>
        <text fg={props.colors.dim}>Enter: save securely · Esc: cancel</text>
      </box>
    </Show>
  );
}
