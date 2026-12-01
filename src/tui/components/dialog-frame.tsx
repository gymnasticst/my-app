/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import type { ThemeColors } from "../themes.js";

/** Shared visual frame for all TUI dialogs. */
export function DialogFrame(props: {
  height: number;
  width?: number;
  colors: ThemeColors;
  children: React.ReactNode;
}) {
  return (
    <Box flexDirection="column" height={props.height} width={props.width} borderStyle="round" borderColor={props.colors.border} paddingX={1} overflow="hidden">
      {props.children}
    </Box>
  );
}
