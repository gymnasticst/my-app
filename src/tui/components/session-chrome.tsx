/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import { truncate } from "../../util/text.js";
import type { ThemeColors } from "../themes.js";
import type { ViewLine } from "../viewport.js";

export type SessionTabLabel = { title: string };
export type SessionListItem = { id: string; title: string };

export function SessionHeader(props: {
  height: number;
  brand: string;
  version: string;
  directory: string;
  branch?: string;
  model?: string;
  agentName: string;
  colors: ThemeColors;
}) {
  const { colors } = props;
  return (
    <Box height={props.height} paddingX={1}>
      <Text wrap="truncate-end">
        <Text color={colors.accent} bold>{props.brand}</Text>
        <Text color={colors.dim}> {props.version} </Text>
        <Text color={colors.muted}>{props.directory}</Text>
        {props.branch ? <Text color={colors.dim}> · {props.branch}</Text> : null}
        <Text color={colors.dim}> · </Text>
        <Text color={props.model ? colors.secondary : colors.warning}>{props.model ?? "no model"}</Text>
        <Text color={colors.dim}> · </Text>
        <Text color={colors.accent}>{props.agentName}</Text>
      </Text>
    </Box>
  );
}

export function SessionTabsBar(props: {
  visible: boolean;
  height: number;
  vertical: boolean;
  terminalWidth: number;
  tabs: readonly SessionTabLabel[];
  activeIndex: number;
  indicators?: string;
  colors: ThemeColors;
  onSelect: (index: number) => void;
}) {
  if (!props.visible) return null;
  return (
    <Box
      height={props.height}
      paddingX={1}
      gap={props.vertical ? 0 : 2}
      flexDirection={props.vertical ? "column" : "row"}
    >
      {props.tabs.slice(0, props.vertical ? 4 : 9).map((tab, index) => (
        <Text
          key={index}
          color={index === props.activeIndex ? props.colors.accent : props.colors.dim}
          bold={index === props.activeIndex}
          wrap="truncate-end"
          onMouseUp={() => props.onSelect(index)}
        >
          {props.indicators === "numbers" ? index + 1 : index === props.activeIndex ? "●" : "○"}{" "}
          {truncate(tab.title, props.vertical ? Math.max(12, props.terminalWidth - 8) : 22)}
        </Text>
      ))}
    </Box>
  );
}

export function SessionFrame(props: {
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
  const { colors } = props;
  const transcriptRows = Math.max(1, props.height - (props.aboveLine ? 1 : 0));
  const maxOffset = Math.max(0, props.totalLines - props.height);
  const marker = maxOffset === 0
    ? props.height - 1
    : Math.round((1 - Math.min(1, props.scrollOffset / maxOffset)) * (props.height - 1));

  return (
    <Box flexDirection="row" height={props.height} paddingX={1} overflow="hidden" gap={1}>
      {props.showSidebar ? (
        <Box
          flexDirection="column"
          width={props.sidebarWidth}
          height={props.height}
          borderStyle="single"
          borderColor={colors.border}
          paddingX={1}
          overflow="hidden"
        >
          <Text color={colors.accent} bold>Sessions</Text>
          {props.sessions.map((session) => (
            <Text
              key={session.id}
              color={session.id === props.currentSessionId ? colors.accent : colors.muted}
              bold={session.id === props.currentSessionId}
              wrap="truncate-end"
              onMouseUp={() => props.onSelectSession(session.id)}
            >
              {session.id === props.currentSessionId ? "› " : "  "}
              {truncate(session.title, props.sidebarWidth - 7)}
            </Text>
          ))}
          {props.sessions.length === 0 ? <Text color={colors.dim}>No saved sessions</Text> : null}
          <Text color={colors.dim}>ctrl+o · browse</Text>
        </Box>
      ) : null}
      <Box flexDirection="column" flexGrow={1} height={props.height} overflow="hidden">
        {props.aboveLine ? <Text color={colors.dim}>{props.aboveLine}</Text> : null}
        {props.lines.slice(0, transcriptRows).map((line, index) => (
          <Text
            key={index}
            color={line.color}
            dimColor={line.dim}
            bold={line.bold}
            italic={line.italic}
            wrap="truncate-end"
          >
            {line.text || " "}
          </Text>
        ))}
      </Box>
      {props.showScrollbar ? (
        <Box flexDirection="column" width={1} height={props.height}>
          {Array.from({ length: props.height }, (_, index) => (
            <Text key={index} color={index === marker ? colors.accent : colors.dim}>
              {index === marker ? "█" : "│"}
            </Text>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}
