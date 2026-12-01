/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import type { ThemeColors } from "../themes.js";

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
