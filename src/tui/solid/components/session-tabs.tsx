/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";
import { truncate } from "../../../util/text.js";

export interface SessionTabItem {
  id: string;
  title: string;
}

export function SessionTabsBar(props: {
  sessions: readonly SessionTabItem[];
  activeSessionId?: string;
  colors: ThemeColors;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  canReopen?: boolean;
  onReopen?: () => void;
  onNew: () => void;
}) {
  return (
    <box height={1} flexDirection="row" gap={2} paddingLeft={1} paddingRight={1} overflow="hidden">
      <For each={props.sessions.slice(0, 8)}>
        {(session) => (
          <box flexDirection="row" gap={0}>
            <text
              fg={session.id === props.activeSessionId ? props.colors.accent : props.colors.muted}
              attributes={session.id === props.activeSessionId ? 1 : undefined}
              wrapMode="none"
              truncate
              onMouseUp={() => props.onSelect(session.id)}
            >
              {session.id === props.activeSessionId ? "› " : "  "}{truncate(session.title, 16)}
            </text>
            <text fg={props.colors.dim} wrapMode="none" onMouseUp={() => props.onClose(session.id)}>×</text>
          </box>
        )}
      </For>
      <Show when={props.sessions.length >= 8}>
        <text fg={props.colors.dim} wrapMode="none">+{props.sessions.length - 8}</text>
      </Show>
      <Show when={props.canReopen}>
        <text fg={props.colors.accent} wrapMode="none" onMouseUp={props.onReopen}>[↶]</text>
      </Show>
      <text fg={props.colors.success} wrapMode="none" onMouseUp={props.onNew}>[+]</text>
    </box>
  );
}
