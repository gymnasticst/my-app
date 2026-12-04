/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo } from "solid-js";
import { useKeyboard, usePaste } from "@opentui/solid";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import type { DialogItem } from "../context/dialog.js";
import type { ThemeColors } from "../../themes.js";

export interface DialogSelectEntry {
  readonly item: DialogItem;
  readonly index: number;
}

export function filterDialogItems(options: readonly DialogItem[], query: string): DialogItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...options];
  return options.filter((item) =>
    `${item.label} ${item.value} ${item.hint ?? ""}`.toLowerCase().includes(normalized),
  );
}

export function visibleDialogItems(
  items: readonly DialogItem[],
  selectedIndex: number,
  limit: number,
): DialogSelectEntry[] {
  const count = Math.max(1, limit);
  const start = Math.min(
    Math.max(0, selectedIndex - count + 1),
    Math.max(0, items.length - count),
  );
  return items.slice(start, start + count).map((item, offset) => ({ item, index: start + offset }));
}

/** Shared searchable selection list used by model, provider, command and settings dialogs. */
export function DialogSelect(props: {
  options: readonly DialogItem[];
  query: string;
  selectedIndex: number;
  height: number;
  selectedValue?: string;
  emptyLabel?: string;
  colors: ThemeColors;
  onQueryChange(query: string): void;
  onIndexChange(index: number): void;
  onSelect(item: DialogItem): void;
  onFavorite?(item: DialogItem | undefined): void;
}) {
  const filtered = createMemo(() => filterDialogItems(props.options, props.query));
  const selectedIndex = () => Math.max(0, Math.min(props.selectedIndex, filtered().length - 1));
  const visible = createMemo(() => visibleDialogItems(filtered(), selectedIndex(), props.height));

  usePaste((event) => {
    const pasted = stripAnsiSequences(decodePasteBytes(event.bytes));
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    props.onQueryChange(props.query + pasted);
  });

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (
      props.onFavorite &&
      !props.query.trim() &&
      key.ctrl &&
      key.name.toLowerCase() === "f" &&
      !key.meta &&
      !key.super &&
      !key.hyper
    ) {
      key.preventDefault();
      key.stopPropagation();
      props.onFavorite(filtered()[selectedIndex()]);
      return;
    }
    if (key.name === "up" || key.name === "down") {
      key.preventDefault();
      key.stopPropagation();
      const count = filtered().length;
      if (!count) return;
      props.onIndexChange((selectedIndex() + (key.name === "up" ? -1 : 1) + count) % count);
      return;
    }
    if (key.name === "return") {
      key.preventDefault();
      key.stopPropagation();
      const selected = filtered()[selectedIndex()];
      if (selected) props.onSelect(selected);
      return;
    }
    if (key.name === "backspace") {
      key.preventDefault();
      key.stopPropagation();
      props.onQueryChange(props.query.slice(0, -1));
      return;
    }
    if (!key.ctrl && !key.meta && !key.super && !key.hyper) {
      const typed = key.name === "space" ? " " : key.sequence;
      if (typed && typed.length === 1 && typed >= " ") {
        key.preventDefault();
        key.stopPropagation();
        props.onQueryChange(props.query + typed);
      }
    }
  });

  return (
    <box flexDirection="column" flexGrow={1} overflow="hidden">
      <For each={visible()}>
        {(entry) => (
          <text
            wrapMode="none"
            truncate
            onMouseUp={() => props.onSelect(entry.item)}
          >
            <span style={{
              fg: entry.index === selectedIndex() ? props.colors.selectionText : props.colors.text,
              bg: entry.index === selectedIndex() ? props.colors.accent : undefined,
            }}>
              {entry.index === selectedIndex() ? "› " : "  "}
              {entry.item.value === props.selectedValue ? "✓ " : "  "}
              {entry.item.label}
              {entry.item.hint ? `  · ${entry.item.hint}` : ""}
            </span>
          </text>
        )}
      </For>
      <Show when={filtered().length === 0}>
        <text fg={props.colors.dim}>{props.emptyLabel ?? "No matching items"}</text>
      </Show>
    </box>
  );
}
