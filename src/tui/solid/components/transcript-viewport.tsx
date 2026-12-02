/** @jsxImportSource @opentui/solid */
import { createEffect, For, Show } from "solid-js";
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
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
  onScrollOffsetChange?: (offset: number) => void;
}) {
  let viewport: ScrollBoxRenderable | undefined;
  const viewportHeight = () => Math.max(1, props.height - (props.aboveLine ? 1 : 0));
  const maxOffset = () => Math.max(0, props.totalLines - viewportHeight());

  createEffect(() => {
    const target = Math.max(0, maxOffset() - props.scrollOffset);
    viewport?.scrollTo({ x: 0, y: target });
  });

  return (
    <box flexDirection="column" flexGrow={1} height={props.height} overflow="hidden">
      <Show when={props.aboveLine}>
        <text fg={props.colors.dim} wrapMode="none" truncate>{props.aboveLine}</text>
      </Show>
      <scrollbox
        ref={(value: ScrollBoxRenderable) => { viewport = value; }}
        flexGrow={1}
        minHeight={0}
        scrollY
        verticalScrollbarOptions={{
          visible: props.showScrollbar ?? false,
          onChange: (position) => props.onScrollOffsetChange?.(Math.max(0, maxOffset() - position)),
        }}
        contentOptions={{ layoutMode: "list" }}
      >
        <For each={props.lines}>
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
      </scrollbox>
    </box>
  );
}
