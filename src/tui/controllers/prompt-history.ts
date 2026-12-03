import { appendFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { ensureDir } from "../../util/paths.js";
import { writeFileAtomic } from "../../util/atomic.js";

export interface PromptHistoryController {
  add(prompt: string): void;
  step(direction: -1 | 1, currentDraft: string): string | undefined;
  reset(): void;
  isNavigating(): boolean;
  entries(): readonly string[];
}

export const MAX_HISTORY_ENTRIES = 50;

interface StoredPromptHistoryEntry {
  prompt: string;
}

export function parsePromptHistory(source: string, limit = MAX_HISTORY_ENTRIES): string[] {
  const entries: string[] = [];
  for (const line of source.split("\n")) {
    if (!line.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const prompt = (parsed as Record<string, unknown>).prompt;
      if (typeof prompt !== "string" || !prompt.trim()) continue;
      entries.push(prompt);
    } catch {
      // A damaged line must not make the rest of the prompt history unavailable.
    }
  }
  return entries.slice(-Math.max(1, limit));
}

/** OpenCode-style bounded prompt history with draft restoration and durable JSONL storage. */
export function createPromptHistoryController(limit = MAX_HISTORY_ENTRIES, historyPath?: string): PromptHistoryController {
  const boundedLimit = Math.max(1, Math.floor(limit));
  const entries = historyPath
    ? parsePromptHistory(readHistory(historyPath), boundedLimit)
    : [];
  let index = -1;
  let draft = "";

  const persist = (append?: string) => {
    if (!historyPath) return;
    try {
      ensureDir(dirname(historyPath));
      if (append !== undefined && entries.length <= boundedLimit) {
        appendFileSync(historyPath, JSON.stringify({ prompt: append } satisfies StoredPromptHistoryEntry) + "\n", { mode: 0o600 });
        return;
      }
      writeFileAtomic(historyPath, entries.map((prompt) => JSON.stringify({ prompt } satisfies StoredPromptHistoryEntry)).join("\n") + (entries.length ? "\n" : ""), 0o600);
    } catch {
      // Prompt history is best-effort state and must never prevent the TUI from starting.
    }
  };

  return {
    add(prompt) {
      const value = prompt.trim();
      if (!value) return;
      if (entries.at(-1) === value) {
        index = -1;
        draft = "";
        return;
      }
      entries.push(value);
      const trimmed = entries.length > boundedLimit;
      if (trimmed) entries.splice(0, entries.length - boundedLimit);
      index = -1;
      draft = "";
      persist(trimmed ? undefined : value);
    },
    step(direction, currentDraft) {
      if (!entries.length) return undefined;
      if (index === -1) {
        draft = currentDraft;
        index = entries.length;
      }
      index += direction;
      if (index >= entries.length) {
        index = -1;
        const restored = draft;
        draft = "";
        return restored;
      }
      if (index < 0) index = 0;
      return entries[index];
    },
    reset() {
      index = -1;
      draft = "";
    },
    isNavigating: () => index !== -1,
    entries: () => [...entries],
  };
}

function readHistory(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

export interface RestoredPromptHistoryEntry {
  prompt: string;
  shellMode: boolean;
}

/** Encode the shell-mode marker in history so recalled commands restore their input mode. */
export function encodePromptHistoryEntry(prompt: string, shellMode: boolean): string {
  return shellMode ? "!" + prompt : prompt;
}

export function decodePromptHistoryEntry(entry: string): RestoredPromptHistoryEntry {
  return entry.startsWith("!")
    ? { prompt: entry.slice(1), shellMode: true }
    : { prompt: entry, shellMode: false };
}
