/** @jsxImportSource @opentui/solid */
import { createMemo, createEffect, For } from "solid-js";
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
}) {
  let viewport: ScrollBoxRenderable | undefined;
  const maxOffset = () => Math.max(0, props.totalLines - props.height);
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
