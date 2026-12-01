/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import type { ThemeColors } from "../themes.js";
import type { ViewLine } from "../viewport.js";

export function TranscriptViewport(props: {
  height: number;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  aboveLine?: string;
  showScrollbar?: boolean;
  colors: ThemeColors;
}) {
  const transcriptRows = Math.max(1, props.height - (props.aboveLine ? 1 : 0));
  const maxOffset = Math.max(0, props.totalLines - props.height);
  const marker = maxOffset === 0
    ? props.height - 1
    : Math.round((1 - Math.min(1, props.scrollOffset / maxOffset)) * (props.height - 1));

  return (
    <Box flexDirection="row" flexGrow={1} height={props.height} overflow="hidden" gap={1}>
      <Box flexDirection="column" flexGrow={1} height={props.height} overflow="hidden">
        {props.aboveLine ? <Text color={props.colors.dim}>{props.aboveLine}</Text> : null}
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
            <Text key={index} color={index === marker ? props.colors.accent : props.colors.dim}>
              {index === marker ? "█" : "│"}
            </Text>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}
