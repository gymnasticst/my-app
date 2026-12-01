/** @jsxImportSource @opentui/react */
import React from "react";
import { Box } from "../opentui-compat.js";
import { SessionSidebar, type SessionListItem } from "../components/session-sidebar.js";
import { TranscriptViewport } from "../components/transcript-viewport.js";
import type { ThemeColors } from "../themes.js";
import type { ViewLine } from "../viewport.js";

/** Session route composes the transcript with the optional session navigation pane. */
export function SessionScreen(props: {
  height: number;
  sidebarWidth: number;
  showSidebar: boolean;
  showScrollbar: boolean;
  sessions: readonly SessionListItem[];
  currentSessionId?: string;
  onSelectSession: (id: string) => void;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  aboveLine?: string;
  colors: ThemeColors;
}) {
  return (
    <Box flexDirection="row" height={props.height} paddingX={1} overflow="hidden" gap={1}>
      {props.showSidebar ? (
        <SessionSidebar
          width={props.sidebarWidth}
          height={props.height}
          sessions={props.sessions}
          currentSessionId={props.currentSessionId}
          onSelectSession={props.onSelectSession}
          colors={props.colors}
        />
      ) : null}
      <TranscriptViewport
        height={props.height}
        lines={props.lines}
        totalLines={props.totalLines}
        scrollOffset={props.scrollOffset}
        aboveLine={props.aboveLine}
        showScrollbar={props.showScrollbar}
        colors={props.colors}
      />
    </Box>
  );
}
