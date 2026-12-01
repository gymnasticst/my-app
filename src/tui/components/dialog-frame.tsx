/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import type { ThemeColors } from "../themes.js";
import type { DialogKind } from "../context/dialog.js";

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

function dialogHint(kind: DialogKind): string {
  if (kind === "help") return "esc closes";
  if (kind === "settings") return "↑↓ navigate · ←→ change · enter edit · ctrl+r reset · type to search · esc close";
  if (kind === "keybindEdit") return "type shortcut · enter save · none disable · empty reset · esc cancel";
  if (kind === "mcpAddName" || kind === "mcpAddRemoteName") return "type server name · enter continue · esc cancel";
  if (kind === "mcpAddCommand") return "type executable and args · enter save · esc cancel";
  if (kind === "mcpAddRemoteUrl") return "type HTTP(S) URL · enter save · esc cancel";
  if (kind === "providerAuth") return "type API key · enter save · esc cancel";
  if (kind === "timelineActions") return "enter apply · esc back";
  if (kind === "worktrees") return "enter inspect path · esc close";
  if (kind === "sessionRename") return "edit title · enter save · esc cancel";
  if (kind === "sessionDeleteConfirm") return "type DELETE · enter confirm · esc cancel";
  return "type to filter · enter selects · esc closes";
}

/** Consistent title and keyboard guidance for every dialog surface. */
export function DialogHeader(props: { title: string; kind: DialogKind; colors: ThemeColors }) {
  return (
    <Text color={props.colors.accent} bold>
      {props.title}
      <Text color={props.colors.dim}>{"  "}{dialogHint(props.kind)}</Text>
    </Text>
  );
}
