/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import { truncate } from "../../util/text.js";
import type { ThemeColors } from "../themes.js";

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
    <Box
      flexDirection="column"
      width={props.width}
      height={props.height}
      borderStyle="single"
      borderColor={props.colors.border}
      paddingX={1}
      overflow="hidden"
    >
      <Text color={props.colors.accent} bold>Sessions</Text>
      {props.sessions.map((session) => (
        <Text
          key={session.id}
          color={session.id === props.currentSessionId ? props.colors.accent : props.colors.muted}
          bold={session.id === props.currentSessionId}
          wrap="truncate-end"
          onMouseUp={() => props.onSelectSession(session.id)}
        >
          {session.id === props.currentSessionId ? "› " : "  "}
          {truncate(session.title, props.width - 7)}
        </Text>
      ))}
      {props.sessions.length === 0 ? <Text color={props.colors.dim}>No saved sessions</Text> : null}
      <Text color={props.colors.dim}>ctrl+o · browse</Text>
    </Box>
  );
}
