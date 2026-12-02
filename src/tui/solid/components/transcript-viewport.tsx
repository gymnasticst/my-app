/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import { TextAttributes } from "@opentui/core";
import type { ThemeColors } from "../../themes.js";
import type { ViewLine } from "../../viewport.js";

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
    <box flexDirection="row" flexGrow={1} height={props.height} overflow="hidden" gap={1}>
      <box flexDirection="column" flexGrow={1} height={props.height} overflow="hidden">
        <Show when={props.aboveLine}>
          <text fg={props.colors.dim} wrapMode="none" truncate>{props.aboveLine}</text>
        </Show>
        <For each={props.lines.slice(0, transcriptRows)}>
          {(line) => (
            <text
              fg={line.dim ? props.colors.dim : (line.color ?? props.colors.text)}
              attributes={(line.bold ? TextAttributes.BOLD : 0) | (line.italic ? TextAttributes.ITALIC : 0)}
              wrapMode="none"
              truncate
            >
              {line.text || " "}
            </text>
          )}
        </For>
      </box>
      <Show when={props.showScrollbar}>
        <box flexDirection="column" width={1} height={props.height}>
          <For each={Array.from({ length: props.height }, (_, index) => index)}>
            {(index) => (
              <text fg={index === marker ? props.colors.accent : props.colors.dim} wrapMode="none">
                {index === marker ? "█" : "│"}
              </text>
            )}
          </For>
        </box>
      </Show>
    </box>
  );
}
