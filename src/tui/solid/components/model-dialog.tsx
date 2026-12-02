/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal } from "solid-js";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import { Dialog, DialogLayout } from "./dialog.js";
import { DialogSelect } from "./dialog-select.js";
import type { DialogItem, DialogState } from "../../controllers/dialog-store.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";
import { readModelPreferences, toggleFavoriteModel } from "../controllers/model-preferences.js";

const LOADING_VALUE = "__loading__";

/** Dedicated model picker: searchable provider-labelled catalog with a non-selectable loading state. */
export function ModelDialog(props: {
  state: DialogState;
  colors: ThemeColors;
  height?: number;
  selectedModel?: string;
  onSelect: (item: DialogItem) => void;
  onError?: (message: string) => void;
}) {
  const dialog = useDialog();
  const dimensions = useTerminalDimensions();
  const [preferences, setPreferences] = createSignal(readModelPreferences());
  const panelHeight = () => Math.max(1, Math.min(props.height ?? 18, dimensions().height - 2));
  const filtered = createMemo(() => {
    const query = dialog.dialog?.query.trim().toLowerCase() ?? "";
    const preferencesValue = preferences();
    const favorites = preferencesValue.favorites;
    const recent = preferencesValue.recent.filter((value) => !favorites.includes(value));
    const items = dialog.dialogItems
      .filter((item) => item.value !== LOADING_VALUE)
      .filter((item) => !query || (item.label + " " + item.value + " " + (item.hint ?? "")).toLowerCase().includes(query));
    const rank = (value: string) => {
      const favorite = favorites.indexOf(value);
      if (favorite >= 0) return favorite;
      const recentIndex = recent.indexOf(value);
      if (recentIndex >= 0) return favorites.length + recentIndex;
      return favorites.length + recent.length;
    };
    return [...items]
      .sort((a, b) => rank(a.value) - rank(b.value) || a.value.localeCompare(b.value))
      .map((item) => {
        const marker = favorites.includes(item.value) ? "★ Favorite" : recent.includes(item.value) ? "Recent" : undefined;
        return { ...item, hint: [marker, item.hint].filter(Boolean).join(" · ") || undefined };
      });
  });
  const loading = createMemo(() => dialog.dialogItems.some((item) => item.value === LOADING_VALUE));
  const visibleItems = createMemo(() => {
    const items = filtered();
    const state = dialog.dialog ?? props.state;
    const limit = Math.max(1, panelHeight() - 10);
    const start = Math.min(Math.max(0, state.index - limit + 1), Math.max(0, items.length - limit));
    return items.slice(start, start + limit).map((item, offset) => ({ item, index: start + offset }));
  });

  usePaste((event) => {
    const state = dialog.dialog;
    if (!state) return;
    const pasted = stripAnsiSequences(decodePasteBytes(event.bytes));
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    dialog.setDialog({ ...state, query: state.query + pasted, index: 0 });
  });

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    const state = dialog.dialog;
    if (!state) return;
    if (key.name === "escape") {
      key.preventDefault();
      key.stopPropagation();
      dialog.pop();
      return;
    }
    if (key.name === "up" || key.name === "down") {
      key.preventDefault();
      key.stopPropagation();
      const count = filtered().length;
      if (!count) return;
      dialog.setDialog({ ...state, index: (state.index + (key.name === "up" ? -1 : 1) + count) % count });
      return;
    }
    if (!state.query.trim() && key.ctrl && key.name.toLowerCase() === "f" && !key.meta && !key.super && !key.hyper) {
      key.preventDefault();
      key.stopPropagation();
      const selected = filtered()[state.index];
      if (!selected) return;
      try {
        const next = toggleFavoriteModel(selected.value);
        setPreferences(next);
        const nextIndex = filtered().findIndex((item) => item.value === selected.value);
        dialog.setDialog({ ...state, index: Math.max(0, nextIndex) });
      } catch (cause) {
        props.onError?.(cause instanceof Error ? cause.message : String(cause));
      }
      return;
    }
    if (key.name === "return") {
      key.preventDefault();
      key.stopPropagation();
      const selected = filtered()[state.index];
      if (selected) props.onSelect(selected);
      return;
    }
    if (key.name === "backspace") {
      key.preventDefault();
      key.stopPropagation();
      dialog.setDialog({ ...state, query: state.query.slice(0, -1), index: 0 });
      return;
    }
    if (!key.ctrl && !key.meta && !key.super && !key.hyper) {
      const typed = key.name === "space" ? " " : key.sequence;
      if (typed && typed.length === 1 && typed >= " ") {
        key.preventDefault();
        key.stopPropagation();
        dialog.setDialog({ ...state, query: state.query + typed, index: 0 });
      }
    }
  });

  const state = () => dialog.dialog ?? props.state;
  return (
    <Dialog
      width={88}
      height={panelHeight()}
      backgroundColor={props.colors.bg}
      borderColor={props.colors.border}
      onClose={() => dialog.pop()}
    >
      <DialogLayout
        title="Select model"
        description={state().query ? `Filter: ${state().query}` : `Current: ${props.selectedModel ?? "not set"} · Search by model ID or provider`}
        footer="↑↓ navigate · enter select · ctrl+f favorite · esc close"
        accentColor={props.colors.accent}
        mutedColor={props.colors.dim}
        onClose={() => dialog.pop()}
      >
        {loading() && filtered().length === 0 ? (
          <text fg={props.colors.dim}>Loading available models from configured providers…</text>
        ) : (
          <DialogSelect
            items={visibleItems()}
            selectedIndex={state().index}
            selectedValue={props.selectedModel}
            empty={filtered().length === 0}
            colors={props.colors}
            onSelect={(item) => { if (item.value !== LOADING_VALUE) props.onSelect(item); }}
          />
        )}
      </DialogLayout>
    </Dialog>
  );
}
