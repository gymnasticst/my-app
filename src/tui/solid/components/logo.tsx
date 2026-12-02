/** @jsxImportSource @opentui/solid */
import { For } from "solid-js";
import { TextAttributes } from "@opentui/core";
import type { ThemeColors } from "../../themes.js";

const full = [
  "█▀▀▀ █▀▀█ █▀▀█ █▀▀▄  ▄▀▀▄ █▀▀▀ █▀▀▄ █__█ ▀▀█▀",
  "█___ █__█ █__█ █__█  █__█ █___ █__█ ██_█ __█_",
  "█___ █__█ █__█ █__█  █▀▀█ █▀▀  █__█ █_██ __█_",
  "▀▀▀▀ ▀▀▀▀ ▀▀▀▀ ▀▀▀▀  ▀__▀ ▀▀▀▀ ▀▀▀▀ ▀__▀ __▀_",
];

const compact = [
  "█▀▀▀ █▀▀█",
  "█___ █__█",
  "█___ █__█",
  "▀▀▀▀ ▀▀▀▀",
];

function renderLine(line: string, colors: ThemeColors, compactMode: boolean) {
  return Array.from(line).map((char, index) => {
    const shadow = colors.surface;
    if (char === "_") {
      return <text fg={colors.accent} bg={shadow} selectable={false}>{" "}</text>;
    }
    if (char === "^") {
      return <text fg={colors.accent} bg={shadow} selectable={false}>{"▀"}</text>;
    }
    if (char === "~") {
      return <text fg={shadow} selectable={false}>{"▀"}</text>;
    }
    if (char === ",") {
      return <text fg={shadow} selectable={false}>{"▄"}</text>;
    }
    return (
      <text
        fg={compactMode ? colors.text : colors.accent}
        attributes={TextAttributes.BOLD}
        selectable={false}
      >
        {char}
      </text>
    );
  });
}

/** Adaptive CodeAgent wordmark following OpenCode's centered responsive logo slot. */
export function CodeAgentLogo(props: { width: number; height: number; colors: ThemeColors }) {
  const lines = () => props.width < 22 ? compact : full;
  return (
    <box flexDirection="column">
      <For each={props.height < 12 ? [] : lines()}>
        {(line) => <box flexDirection="row">{renderLine(line, props.colors, props.width < 22)}</box>}
      </For>
    </box>
  );
}
