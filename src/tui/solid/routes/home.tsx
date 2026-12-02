/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import { TranscriptViewport } from "../components/transcript-viewport.js";
import { truncate } from "../../../util/text.js";
import type { SessionListItem } from "../components/session-sidebar.js";
import type { ThemeColors } from "../../themes.js";
import type { ViewLine } from "../../viewport.js";

/** SolidJS port of the Home route's presentational surface. */
export function HomeScreen(props: {
  height: number;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  aboveLine?: string;
  colors: ThemeColors;
  sessions: readonly SessionListItem[];
  showRecent: boolean;
  onSelectSession: (id: string) => void;
}) {
  return (
    <box flexDirection="row" height={props.height} paddingLeft={1} paddingRight={1} overflow="hidden" gap={1}>
      <box flexGrow={1} height={props.height} overflow="hidden">
        <TranscriptViewport
          height={props.height}
          lines={props.lines}
          totalLines={props.totalLines}
          scrollOffset={props.scrollOffset}
          aboveLine={props.aboveLine}
          colors={props.colors}
          showScrollbar={false}
        />
      </box>
      <Show when={props.showRecent && props.sessions.length > 0}>
        <box
          width={30}
          height={props.height}
          flexDirection="column"
          borderStyle="single"
          borderColor={props.colors.border}
          paddingLeft={1}
          paddingRight={1}
          overflow="hidden"
        >
          <text fg={props.colors.accent} attributes={1}>Recent sessions</text>
          <For each={props.sessions.slice(0, 8)}>
            {(session) => (
              <text
                fg={props.colors.muted}
                wrapMode="none"
                truncate
                onMouseUp={() => props.onSelectSession(session.id)}
              >
                {truncate(session.title, 26)}
              </text>
            )}
          </For>
          <text fg={props.colors.dim}>Ctrl+O · browse all</text>
        </box>
      </Show>
    </box>
  );
}
