/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";

export interface CompletionListItem {
  item: string;
  index: number;
}

export function CompletionList(props: {
  items: readonly CompletionListItem[];
  selectedIndex: number;
  colors: ThemeColors;
  onSelect(index: number): void;
}) {
  return (
    <Show when={props.items.length > 0}>
      <box borderStyle="rounded" borderColor={props.colors.border} paddingLeft={1} paddingRight={1} height={Math.min(props.items.length, 5) + 1} flexDirection="column">
        <For each={props.items}>
          {(entry) => (
            <text wrapMode="none" truncate onMouseUp={() => props.onSelect(entry.index)}>
              <span style={{
                fg: entry.index === props.selectedIndex ? props.colors.selectionText : props.colors.text,
                bg: entry.index === props.selectedIndex ? props.colors.accent : undefined,
              }}>
                {entry.index === props.selectedIndex ? "› " : "  "}{entry.item}
              </span>
            </text>
          )}
        </For>
      </box>
    </Show>
  );
}
