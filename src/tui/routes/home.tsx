/** @jsxImportSource @opentui/react */
import React from "react";
import { SessionFrame, type SessionListItem } from "../components/session-chrome.js";
import type { ThemeColors } from "../themes.js";
import type { ViewLine } from "../viewport.js";

/** Home route owns the welcome surface; the composer and app chrome stay mounted above it. */
export function HomeScreen(props: {
  height: number;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  aboveLine?: string;
  colors: ThemeColors;
}) {
  return (
    <SessionFrame
      height={props.height}
      sidebarWidth={0}
      showSidebar={false}
      showScrollbar={false}
      sessions={[]}
      onSelectSession={() => undefined}
      lines={props.lines}
      totalLines={props.totalLines}
      scrollOffset={props.scrollOffset}
      aboveLine={props.aboveLine}
      colors={props.colors}
    />
  );
}
