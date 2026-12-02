/** @jsxImportSource @opentui/solid */
import { createMemo, createEffect, For, onCleanup } from "solid-js";
import type { ScrollBoxRenderable } from "@opentui/core";
import type { ThemeColors } from "../../themes.js";
import type { ViewLine } from "../../viewport.js";
import { TranscriptMessage } from "./transcript-message.js";

interface TranscriptMessageGroup {
  id: string;
  role?: "user" | "assistant";
  lines: ViewLine[];
}

export function TranscriptViewport(props: {
  height: number;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  showScrollbar?: boolean;
  colors: ThemeColors;
  highlightQuery?: string;
  onScrollOffsetChange?: (offset: number) => void;
  onScrollHeightChange?: (height: number) => void;
}) {
  let viewport: ScrollBoxRenderable | undefined;
  const messages = createMemo<TranscriptMessageGroup[]>(() => {
    const result: TranscriptMessageGroup[] = [];
    props.lines.forEach((line, index) => {
      const id = line.messageId ?? line.id ?? `transcript-row-${index}`;
      const current = result[result.length - 1];
      if (current?.id === id) {
        current.lines.push(line);
        current.role ??= line.role;
        return;
      }
      result.push({ id, role: line.role, lines: [line] });
    });
    return result;
  });
  const maxOffset = () => Math.max(0, (viewport?.scrollHeight ?? props.totalLines) - props.height);
  const reportScrollHeight = () => {
    if (viewport && !viewport.isDestroyed) props.onScrollHeightChange?.(viewport.scrollHeight);
  };
  const syncScroll = () => {
    if (!viewport || viewport.isDestroyed) return;
    const target = props.scrollOffset === 0 ? Infinity : Math.max(0, maxOffset() - props.scrollOffset);
    viewport.scrollTo({ x: 0, y: target });
    reportScrollHeight();
  };
  const contentResized = () => syncScroll();
  const bindViewport = (value: ScrollBoxRenderable) => {
    if (viewport && !viewport.isDestroyed) viewport.content.off("resize", contentResized);
    viewport = value;
    viewport.content.on("resize", contentResized);
    syncScroll();
  };

  createEffect(() => {
    messages();
    props.totalLines;
    props.height;
    props.scrollOffset;
    syncScroll();
  });
  onCleanup(() => {
    if (viewport && !viewport.isDestroyed) viewport.content.off("resize", contentResized);
    props.onScrollHeightChange?.(0);
  });

  return (
    <box flexDirection="column" flexGrow={1} height={props.height} overflow="hidden">
      <scrollbox
        ref={bindViewport}
        flexGrow={1}
        minHeight={0}
        scrollY
        verticalScrollbarOptions={{
          visible: props.showScrollbar ?? false,
          onChange: (position) => props.onScrollOffsetChange?.(Math.max(0, maxOffset() - position)),
        }}
        contentOptions={{ layoutMode: "list" }}
      >
        <For each={messages()}>
          {(message) => (
            <TranscriptMessage
              role={message.role}
              lines={message.lines}
              colors={props.colors}
              highlightQuery={props.highlightQuery ?? ""}
            />
          )}
        </For>
      </scrollbox>
    </box>
  );
}
