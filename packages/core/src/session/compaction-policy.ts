/**
 * Pure context-budget and retained-tail policy adapted from OpenCode
 * packages/core/src/session/compaction.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Runtime orchestration and summary generation are implemented separately.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */

export type Buffer = number | `${number}%` | undefined;

export interface ModelLimit {
  readonly context: number;
  readonly input?: number;
}

export interface RecentEntry<T> {
  readonly message: T;
  readonly text: string;
}

const RESERVE_MIN = 16_000;
const RESERVE_SHARE = 0.15;
export const TRANSCRIPT_CLIP = 2_000;

/**
 * Largest accepted prompt, or zero when unknown. An input limit above the
 * context limit cannot be used in full because the context also holds output.
 */
export const inputWindow = (limit: ModelLimit): number =>
  limit.input && limit.context ? Math.min(limit.input, limit.context) : limit.input || limit.context;

/**
 * Largest request before automatic compaction. Unknown windows are unbounded
 * until the provider reports an overflow. Invalid/oversized buffers fall back
 * to the default reserve instead of disabling compaction accidentally.
 */
export const calculateCeiling = (limit: ModelLimit, buffer?: Buffer): number => {
  const window = inputWindow(limit);
  if (window <= 0) return Number.POSITIVE_INFINITY;
  const tokens = typeof buffer === "string"
    ? Math.round((window * Number.parseFloat(buffer)) / 100)
    : buffer;
  if (tokens !== undefined && Number.isFinite(tokens) && tokens >= 0 && tokens < window) {
    return window - tokens;
  }
  return window - Math.max(Math.floor(window * RESERVE_SHARE), window >= 2 * RESERVE_MIN ? RESERVE_MIN : 0);
};

/** Largest summary request while reserving room for its generated output. */
export const summaryRoom = (limit: ModelLimit, output = RESERVE_MIN): number =>
  Math.max(0, inputWindow(limit) - Math.min(RESERVE_MIN, Math.max(0, output)));

/** Number of newest entries that fit in a token budget, preserving whole entries. */
export const oldestToDrop = <T>(
  items: readonly T[],
  size: (item: T) => number,
  budget: number,
): number => {
  let total = 0;
  let start = items.length;
  while (start > 0) {
    const next = total + Math.max(0, size(items[start - 1]!));
    if (next > budget) break;
    total = next;
    start -= 1;
  }
  return start;
};

/**
 * Selects the retained tail for a summary checkpoint. Entries are kept whole;
 * when everything fits, only the latest exchange is retained to avoid
 * duplicating the entire conversation alongside its summary.
 */
export const recentStart = <T>(
  entries: readonly RecentEntry<T>[],
  keep: number,
  latestUserIndex: number,
  hasPreviousRecent: boolean,
  estimate: (text: string) => number,
): number => {
  if (entries.length === 0) return 0;
  const start = oldestToDrop(entries, (entry) => estimate(entry.text) + 1, keep);
  if (start > 0) return start;
  if (latestUserIndex > 0) return latestUserIndex;
  return hasPreviousRecent ? 0 : entries.length;
};

/** Clips long transcript content at both ends without splitting Unicode code points. */
export const clipTranscript = (value: string, maximum = TRANSCRIPT_CLIP): string => {
  if (!Number.isInteger(maximum) || maximum < 2) throw new RangeError("maximum must be an integer >= 2");
  const chars = Array.from(value);
  if (chars.length <= maximum) return value;
  const half = Math.floor(maximum / 2);
  const omitted = chars.length - maximum;
  return `${chars.slice(0, half).join("")}\n[… ${omitted} characters omitted …]\n${chars.slice(-half).join("")}`;
};
