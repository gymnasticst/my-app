import type { SessionMessage } from "../../../core/session/model.js";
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

function printable(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

/** Search text and reasoning, tool inputs/outputs, and file paths/content without indexing image bytes. */
export function searchableMessageText(message: SessionMessage): string {
  return message.parts.flatMap((part) => {
    if (part.type === "text" || part.type === "reasoning") return [part.text];
    if (part.type === "tool") {
      return [part.name, part.title ?? "", part.error ?? "", part.output ?? "", printable(part.input)];
    }
    if (part.type === "file") return [part.path, part.content ?? ""];
    if (part.type === "image") return [part.path ?? ""];
    return [];
  }).filter(Boolean).join("\n").trim();
}

/** Case-insensitive line match used to keep transcript highlighting consistent with search. */
export function transcriptLineMatchesQuery(text: string, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  return normalized.length > 0 && text.toLocaleLowerCase().includes(normalized);
}

/** Cycle through a bounded result list in either direction. */
export function nextFindMatchIndex(current: number, total: number, direction: number): number | undefined {
  if (total <= 0) return undefined;
  const step = direction < 0 ? -1 : direction > 0 ? 1 : 0;
  return ((Math.trunc(current) + step) % total + total) % total;
}
