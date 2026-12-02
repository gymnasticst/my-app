/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import { truncate } from "../../../util/text.js";
import type { ThemeColors } from "../../themes.js";

export type SessionListItem = { id: string; title: string };

export function SessionSidebar(props: {
  width: number;
  height: number;
  sessions: readonly SessionListItem[];
  currentSessionId?: string;
  onSelectSession: (id: string) => void;
  colors: ThemeColors;
}) {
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
      <text fg={props.colors.accent} attributes={1}>Sessions</text>
      <For each={props.sessions}>
        {(session) => (
          <text
            fg={session.id === props.currentSessionId ? props.colors.accent : props.colors.muted}
            attributes={session.id === props.currentSessionId ? 1 : undefined}
            wrapMode="none"
            truncate
            onMouseUp={() => props.onSelectSession(session.id)}
          >
            {session.id === props.currentSessionId ? "› " : "  "}
            {truncate(session.title, props.width - 7)}
          </text>
        )}
      </For>
      <Show when={props.sessions.length === 0}>
        <text fg={props.colors.dim}>No saved sessions</text>
      </Show>
      <text fg={props.colors.dim}>ctrl+o · browse</text>
    </box>
  );
}
