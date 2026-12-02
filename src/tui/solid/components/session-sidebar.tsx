/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import { truncate } from "../../../util/text.js";
import type { Session } from "../../../core/session/model.js";
import type { ThemeColors } from "../../themes.js";

export type SessionListItem = { id: string; title: string };

export function SessionSidebar(props: {
  width: number;
  height: number;
  sessions: readonly SessionListItem[];
  activeSession?: Session;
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
      gap={1}
    >
      <scrollbox
        flexGrow={1}
        minHeight={0}
        scrollY
        verticalScrollbarOptions={{ visible: true }}
        contentOptions={{ layoutMode: "list" }}
      >
        <box flexDirection="column" gap={1} paddingRight={1}>
        <Show when={props.activeSession}>
          {(active) => (
            <>
              <text fg={props.colors.accent} attributes={1} wrapMode="none">Current session</text>
              <text fg={props.colors.text} wrapMode="none" truncate>{truncate(active().title, props.width - 5)}</text>
              <text fg={props.colors.muted} wrapMode="none" truncate>Agent · {active().agent ?? "build"}</text>
              <text fg={props.colors.muted} wrapMode="none" truncate>Model · {active().model ?? "not selected"}</text>
              <text fg={props.colors.dim} wrapMode="none">Updated · {new Date(active().updatedAt).toLocaleTimeString()}</text>
            </>
          )}
        </Show>
        <text fg={props.colors.accent} attributes={1} wrapMode="none">Recent sessions</text>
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
  
        </box>
      </scrollbox>
      <text fg={props.colors.dim} wrapMode="none">ctrl+o · browse</text>
    </box>
  );
}
