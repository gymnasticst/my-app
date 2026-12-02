/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js";
import type { PermissionAnswer, PermissionRequest } from "../../../core/permission/engine.js";
import type { ThemeColors } from "../../themes.js";

export function PermissionPrompt(props: {
  request: () => PermissionRequest | undefined;
  colors: ThemeColors;
  onAnswer(answer: PermissionAnswer): void;
}) {
  return (
    <Show when={props.request()}>
      {(request) => (
        <box borderStyle="rounded" borderColor={props.colors.warning} paddingLeft={1} paddingRight={1} flexDirection="column">
          <text fg={props.colors.warning} wrapMode="none" truncate>Permission required · {request().title}</text>
          <text fg={props.colors.muted} wrapMode="none" truncate>{request().action} · {request().resource}</text>
          <Show when={request().details}>
            <text fg={props.colors.text}>{request().details}</text>
          </Show>
          <box flexDirection="row" gap={2}>
            <text fg={props.colors.success} onMouseUp={() => props.onAnswer("allow")}>[A] Allow once</text>
            <text fg={props.colors.accent} onMouseUp={() => props.onAnswer("always")}>[Y] Always</text>
            <text fg={props.colors.error} onMouseUp={() => props.onAnswer("deny")}>[D] Deny</text>
          </box>
        </box>
      )}
    </Show>
  );
}
