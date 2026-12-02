import type { ViewLine } from "../../viewport.js";

/** Compute the bottom-relative transcript offset that places a message near the viewport center. */
export function scrollOffsetForMessage(
  lines: readonly ViewLine[],
  messageId: string,
  viewportHeight: number,
): number | undefined {
  const target = lines.findIndex((line) => line.messageId === messageId);
  if (target < 0) return undefined;
  const height = Math.max(1, Math.floor(viewportHeight));
  const maxOffset = Math.max(0, lines.length - height);
  const start = Math.min(Math.max(0, target - Math.floor(height / 2)), maxOffset);
  return maxOffset - start;
}
