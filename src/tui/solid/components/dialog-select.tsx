/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import type { DialogItem } from "../../controllers/dialog-store.js";
import type { ThemeColors } from "../../themes.js";

/** Reusable selectable list body shared by the modal dialog host. */
export function DialogSelect(props: {
  items: readonly { item: DialogItem; index: number }[];
  selectedIndex: number;
  selectedValue?: string;
  empty: boolean;
  colors: ThemeColors;
  onSelect: (item: DialogItem) => void;
}) {
  return (
    <box flexDirection="column" flexGrow={1} overflow="hidden">
      <For each={props.items}>
        {(entry) => (
          <text wrapMode="none" truncate onMouseUp={() => props.onSelect(entry.item)}>
            <span style={{
              fg: entry.index === props.selectedIndex ? props.colors.selectionText : props.colors.text,
              bg: entry.index === props.selectedIndex ? props.colors.accent : undefined,
            }}>
              {entry.index === props.selectedIndex ? "› " : "  "}{entry.item.value === props.selectedValue ? "✓ " : "  "}{entry.item.label}{entry.item.hint ? `  · ${entry.item.hint}` : ""}
            </span>
          </text>
        )}
      </For>
      <Show when={props.empty}>
        <text fg={props.colors.dim}>No matching items</text>
      </Show>
    </box>
  );
}
