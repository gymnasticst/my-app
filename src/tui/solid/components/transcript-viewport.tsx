/** @jsxImportSource @opentui/solid */
import { createEffect, For, Show } from "solid-js";
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import type { ThemeColors } from "../../themes.js";
import { stripToolStatusIcon, type ViewLine } from "../../viewport.js";
import { transcriptLineMatchesQuery } from "../controllers/session-find.js";

export function TranscriptViewport(props: {
  height: number;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  showScrollbar?: boolean;
  colors: ThemeColors;
  highlightQuery?: string;
  onScrollOffsetChange?: (offset: number) => void;
}) {
  let viewport: ScrollBoxRenderable | undefined;
  const maxOffset = () => Math.max(0, props.totalLines - props.height);

  createEffect(() => {
    const target = Math.max(0, maxOffset() - props.scrollOffset);
    viewport?.scrollTo({ x: 0, y: target });
  });

  return (
    <box flexDirection="column" flexGrow={1} height={props.height} overflow="hidden">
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
            <Show
              when={line.kind === "tool" && line.status}
              fallback={
                <text
                  fg={transcriptLineMatchesQuery(line.text, props.highlightQuery ?? "") ? props.colors.accent : line.dim ? props.colors.dim : (line.color ?? props.colors.text)}
                  attributes={(line.bold || line.kind === "message-header" || line.kind === "tool-group" ? TextAttributes.BOLD : 0) | (line.italic || line.kind === "reasoning" ? TextAttributes.ITALIC : 0)}
                  wrapMode="none"
                  truncate
                >
                  {line.text || " "}
                </text>
              }
            >
              <box flexDirection="row" gap={1} height={1}>
                <text
                  fg={line.status === "completed" ? props.colors.success : line.status === "error" ? props.colors.error : line.status === "denied" ? props.colors.warning : props.colors.accent}
                  wrapMode="none"
                >
                  {line.status === "completed" ? "DONE" : line.status === "running" ? "RUN" : line.status === "error" ? "FAIL" : line.status === "denied" ? "DENIED" : "WAIT"}
                </text>
                <text fg={transcriptLineMatchesQuery(line.text, props.highlightQuery ?? "") ? props.colors.accent : line.color ?? props.colors.text} wrapMode="none" truncate>
                  {stripToolStatusIcon(line.text)}
                </text>
              </box>
            </Show>
          )}
        </For>
      </scrollbox>
    </box>
  );
}
