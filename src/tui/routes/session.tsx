/** @jsxImportSource @opentui/react */
import React from "react";
import { SessionFrame, type SessionListItem } from "../components/session-chrome.js";
import type { ThemeColors } from "../themes.js";
import type { ViewLine } from "../viewport.js";

/** Session route owns transcript navigation and the session list pane. */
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
  return <SessionFrame {...props} />;
}
