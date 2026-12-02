import type { CompletionState } from "./completion.js";

export interface VisibleCompletion {
  item: string;
  index: number;
}

/** Projects the selected completion and its neighbors into a bounded menu window. */
export function getVisibleCompletions(
  state: CompletionState | undefined,
  limit = 5,
): VisibleCompletion[] {
  if (!state || !Number.isInteger(limit) || limit < 1) return [];
  const start = Math.min(
    Math.max(0, state.index - limit + 1),
    Math.max(0, state.items.length - limit),
  );
  return state.items.slice(start, start + limit).map((item, offset) => ({
    item,
    index: start + offset,
  }));
}
