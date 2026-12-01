/** @jsxImportSource @opentui/react */
import React from "react";
import { Box } from "../opentui-compat.js";
import { TranscriptViewport } from "../components/transcript-viewport.js";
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
    <Box flexDirection="row" height={props.height} paddingX={1} overflow="hidden" gap={1}>
      <TranscriptViewport {...props} showScrollbar={false} />
    </Box>
  );
}
