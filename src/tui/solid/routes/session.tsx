/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js";
import { SessionSidebar, type SessionListItem } from "../components/session-sidebar.js";
import { TranscriptViewport } from "../components/transcript-viewport.js";
import type { Session } from "../../../core/session/model.js";
import type { ThemeColors } from "../../themes.js";
import type { ViewLine } from "../../viewport.js";

/** SolidJS port of the Session route composition. */
export function SessionScreen(props: {
  height: number;
  sidebarWidth: number;
  showSidebar: boolean;
  showScrollbar: boolean;
  sessions: readonly SessionListItem[];
  currentSessionId?: string;
  activeSession?: Session;
  onSelectSession: (id: string) => void;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  aboveLine?: string;
  onScrollOffsetChange?: (offset: number) => void;
  colors: ThemeColors;
}) {
  return (
    <box flexDirection="row" height={props.height} paddingLeft={1} paddingRight={1} overflow="hidden" gap={1}>
      <Show when={props.showSidebar}>
        <SessionSidebar
          width={props.sidebarWidth}
          height={props.height}
          sessions={props.sessions}
          currentSessionId={props.currentSessionId}
          activeSession={props.activeSession}
          onSelectSession={props.onSelectSession}
          colors={props.colors}
        />
      </Show>
      <TranscriptViewport
        height={props.height}
        lines={props.lines}
        totalLines={props.totalLines}
        scrollOffset={props.scrollOffset}
        aboveLine={props.aboveLine}
        onScrollOffsetChange={props.onScrollOffsetChange}
        showScrollbar={props.showScrollbar}
        colors={props.colors}
      />
    </box>
  );
}
