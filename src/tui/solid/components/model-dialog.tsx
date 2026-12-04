/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
import { DialogLayout } from "../ui/dialog.js";
import { DialogSelect, filterDialogItems } from "../ui/dialog-select.js";
import type { DialogItem, DialogState } from "../context/dialog.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";
import { readModelPreferences, toggleFavoriteModel } from "../controllers/model-preferences.js";

const LOADING_VALUE = "__loading__";

function rankModels(items: readonly DialogItem[], preferences: ReturnType<typeof readModelPreferences>) {
  const favorites = preferences.favorites;
  const recent = preferences.recent.filter((value) => !favorites.includes(value));
  const rank = (value: string) => {
    const favorite = favorites.indexOf(value);
    if (favorite >= 0) return favorite;
    const recentIndex = recent.indexOf(value);
    if (recentIndex >= 0) return favorites.length + recentIndex;
    return favorites.length + recent.length;
  };
  return [...items]
    .filter((item) => item.value !== LOADING_VALUE)
    .sort((a, b) => rank(a.value) - rank(b.value) || a.value.localeCompare(b.value))
    .map((item) => {
      const marker = favorites.includes(item.value) ? "★ Favorite" : recent.includes(item.value) ? "Recent" : undefined;
      return { ...item, hint: [marker, item.hint].filter(Boolean).join(" · ") || undefined };
    });
}

/** Dedicated model picker: provider-labelled catalog with favorite/recent ranking. */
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
  const state = () => dialog.dialog ?? props.state;
  const ranked = createMemo(() => rankModels(dialog.dialogItems, preferences()));
  const loading = createMemo(() => dialog.dialogItems.some((item) => item.value === LOADING_VALUE));

  const favorite = (selected: DialogItem | undefined) => {
    if (!selected) return;
    try {
      const next = toggleFavoriteModel(selected.value);
      setPreferences(next);
      const nextFiltered = filterDialogItems(rankModels(dialog.dialogItems, next), state().query);
      const nextIndex = nextFiltered.findIndex((item) => item.value === selected.value);
      dialog.setDialog({ ...state(), index: Math.max(0, nextIndex) });
    } catch (cause) {
      props.onError?.(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <DialogLayout
      title="Select model"
      description={state().query ? `Filter: ${state().query}` : `Current: ${props.selectedModel ?? "not set"} · Search by model ID or provider`}
      footer="↑↓ navigate · enter select · ctrl+f favorite · esc close"
      accentColor={props.colors.accent}
      mutedColor={props.colors.dim}
      onClose={() => dialog.pop()}
    >
      {loading() && ranked().length === 0 ? (
        <text fg={props.colors.dim}>Loading available models from configured providers…</text>
      ) : (
        <DialogSelect
          options={ranked()}
          query={state().query}
          selectedIndex={state().index}
          height={Math.max(1, panelHeight() - 10)}
          selectedValue={props.selectedModel}
          emptyLabel="No matching models"
          colors={props.colors}
          onQueryChange={(query) => dialog.setDialog({ ...state(), query, index: 0 })}
          onIndexChange={(index) => dialog.setDialog({ ...state(), index })}
          onSelect={props.onSelect}
          onFavorite={favorite}
        />
      )}
    </DialogLayout>
  );
}
