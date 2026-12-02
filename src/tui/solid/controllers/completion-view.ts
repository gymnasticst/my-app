import type { CompletionState } from "./completion.js";

export interface VisibleCompletion {
  item: string;
  index: number;
}

/**
 * Derives the bounded completion window around the selected item.
 * Keeps the original item index so keyboard and mouse selection address the
 * same entry even when the visible list is scrolled.
 */
export function getVisibleCompletions(
  state: CompletionState | undefined,
  limit = 5,
): VisibleCompletion[] {
  if (!state || state.items.length === 0) return [];

  const visibleLimit = Math.max(1, Math.floor(limit));
  const start = Math.min(
    Math.max(0, state.index - visibleLimit + 1),
    Math.max(0, state.items.length - visibleLimit),
  );

  return state.items
    .slice(start, start + visibleLimit)
    .map((item, offset) => ({ item, index: start + offset }));
}
