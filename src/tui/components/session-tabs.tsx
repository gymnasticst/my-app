/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import { truncate } from "../../util/text.js";
import type { ThemeColors } from "../themes.js";

export type SessionTabLabel = { title: string };

export interface SessionTabsWindow {
  start: number;
  end: number;
  before: number;
  after: number;
}

/** Keep the selected tab visible even when the tab rail is narrower than the tab list. */
export function sessionTabsWindow(length: number, activeIndex: number, capacity: number): SessionTabsWindow {
  const count = Math.max(0, Math.floor(length));
  const visible = Math.max(1, Math.floor(capacity));
  if (count <= visible) return { start: 0, end: count, before: 0, after: 0 };

  const active = Math.max(0, Math.min(activeIndex, count - 1));
  let start = Math.max(0, Math.min(active - Math.floor(visible / 2), count - visible));
  let end = start + visible;

  // Reserve one visible slot for the leading/trailing overflow marker.
  if (start > 0) {
    start += 1;
    end = start + visible - 1;
  }
  if (end < count) end -= 1;
  if (active < start) start = active;
  if (active >= end) start = active - (visible - 1);
  start = Math.max(0, Math.min(start, count - visible));
  end = Math.min(count, start + visible);
  return { start, end, before: start, after: count - end };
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
  if (!props.visible || props.tabs.length === 0) return null;

  const capacity = props.vertical
    ? Math.max(1, Math.min(4, props.height - 2))
    : Math.max(1, Math.min(9, Math.floor((props.terminalWidth - 8) / 14)));
  const window = sessionTabsWindow(props.tabs.length, props.activeIndex, capacity);
  const marker = (count: number) => count > 0 ? `…${count} ` : "";
  const visibleTabs = props.tabs.slice(window.start, window.end);

  return (
    <Box
      height={props.height}
      paddingX={1}
      gap={props.vertical ? 0 : 2}
      flexDirection={props.vertical ? "column" : "row"}
      overflow="hidden"
    >
      {window.before > 0 ? (
        <Text color={props.colors.dim} wrap="truncate-end">{marker(window.before)}</Text>
      ) : null}
      {visibleTabs.map((tab, offset) => {
        const index = window.start + offset;
        const selected = index === props.activeIndex;
        const width = props.vertical
          ? Math.max(8, props.terminalWidth - 8)
          : Math.max(8, Math.floor((props.terminalWidth - 8) / Math.max(1, capacity)) - 3);
        const indicator = props.indicators === "numbers"
          ? String(index + 1)
          : selected ? "●" : "○";
        return (
          <Text
            key={index}
            color={selected ? props.colors.accent : props.colors.dim}
            bold={selected}
            wrap="truncate-end"
            onMouseUp={() => props.onSelect(index)}
          >
            {indicator} {truncate(tab.title, width)}
          </Text>
        );
      })}
      {window.after > 0 ? (
        <Text color={props.colors.dim} wrap="truncate-end">…{window.after}</Text>
      ) : null}
    </Box>
  );
}
