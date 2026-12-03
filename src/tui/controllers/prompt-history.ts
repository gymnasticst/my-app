import { appendFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { ensureDir } from "../../util/paths.js";
import { writeFileAtomic } from "../../util/atomic.js";
import type { PastedTextEntry } from "../prompt/paste.js";

export interface PromptHistoryFile {
  uri: string;
  name?: string;
  description?: string;
}

export interface PromptHistoryAgent {
  name: string;
}

export interface PromptHistorySkill {
  id: string;
}

export interface PromptHistoryEntry {
  text: string;
  files: PromptHistoryFile[];
  agents: PromptHistoryAgent[];
  skills: PromptHistorySkill[];
  pasted: PastedTextEntry[];
  mode: "normal" | "shell";
}

export interface PromptHistoryController {
  add(prompt: string | PromptHistoryEntry): void;
  step(direction: -1 | 1, currentDraft: string | PromptHistoryEntry): PromptHistoryEntry | undefined;
  reset(): void;
  isNavigating(): boolean;
  entries(): readonly PromptHistoryEntry[];
}

export const MAX_HISTORY_ENTRIES = 50;

function emptyEntry(text = ""): PromptHistoryEntry {
  return { text, files: [], agents: [], skills: [], pasted: [], mode: "normal" };
}

function normalizeEntry(value: unknown): PromptHistoryEntry | undefined {
  if (typeof value === "string") {
    if (!value.trim()) return undefined;
    if (value.startsWith("!")) return { ...emptyEntry(value.slice(1)), mode: "shell" };
    return emptyEntry(value);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;

  // Read the previous CodeAgent JSONL shape during the one-time history format transition.
  if (typeof input.prompt === "string") {
    if (!input.prompt.trim()) return undefined;
    if (input.prompt.startsWith("!")) return { ...emptyEntry(input.prompt.slice(1)), mode: "shell" };
    return emptyEntry(input.prompt);
  }
  if (typeof input.text !== "string") return undefined;

  const files = Array.isArray(input.files)
    ? input.files.filter((item): item is PromptHistoryFile =>
        Boolean(item && typeof item === "object" && typeof (item as PromptHistoryFile).uri === "string"),
      ).map((item) => ({ ...item }))
    : [];
  const agents = Array.isArray(input.agents)
    ? input.agents.filter((item): item is PromptHistoryAgent =>
        Boolean(item && typeof item === "object" && typeof (item as PromptHistoryAgent).name === "string"),
      ).map((item) => ({ ...item }))
    : [];
  const skills = Array.isArray(input.skills)
    ? input.skills.filter((item): item is PromptHistorySkill =>
        Boolean(item && typeof item === "object" && typeof (item as PromptHistorySkill).id === "string"),
      ).map((item) => ({ ...item }))
    : [];
  const pasted = Array.isArray(input.pasted)
    ? input.pasted.filter((item): item is PastedTextEntry =>
        Boolean(item && typeof item === "object" &&
          typeof (item as PastedTextEntry).placeholder === "string" &&
          typeof (item as PastedTextEntry).text === "string"),
      ).map((item) => ({ ...item }))
    : [];
  const mode = input.mode === "shell" ? "shell" : "normal";
  if (!input.text.trim() && !files.length && !agents.length && !skills.length && !pasted.length) return undefined;
  return { text: input.text, files, agents, skills, pasted, mode };
}

export function parsePromptHistory(source: string, limit = MAX_HISTORY_ENTRIES): PromptHistoryEntry[] {
  const entries: PromptHistoryEntry[] = [];
  for (const line of source.split("\n")) {
    if (!line.trim()) continue;
    try {
      const parsed = normalizeEntry(JSON.parse(line));
      if (parsed) entries.push(parsed);
    } catch {
      // A damaged line must not make the rest of the prompt history unavailable.
    }
  }
  return entries.slice(-Math.max(1, limit));
}

/** OpenCode-style structured prompt history with draft and attachment restoration. */
export function createPromptHistoryController(limit = MAX_HISTORY_ENTRIES, historyPath?: string): PromptHistoryController {
  const boundedLimit = Math.max(1, Math.floor(limit));
  const entries = historyPath
    ? parsePromptHistory(readHistory(historyPath), boundedLimit)
    : [];
  let index = -1;
  let draft: PromptHistoryEntry | undefined;

  const persist = (append?: PromptHistoryEntry) => {
    if (!historyPath) return;
    try {
      ensureDir(dirname(historyPath));
      if (append !== undefined && entries.length <= boundedLimit) {
        appendFileSync(historyPath, JSON.stringify(append) + "\n", { mode: 0o600 });
        return;
      }
      writeFileAtomic(historyPath, entries.map((entry) => JSON.stringify(entry)).join("\n") + (entries.length ? "\n" : ""), 0o600);
    } catch {
      // Prompt history is best-effort state and must never prevent the TUI from starting.
    }
  };

  return {
    add(value) {
      const entry = normalizeEntry(value);
      if (!entry) return;
      if (JSON.stringify(entries.at(-1)) === JSON.stringify(entry)) {
        index = -1;
        draft = undefined;
        return;
      }
      entries.push(entry);
      const trimmed = entries.length > boundedLimit;
      if (trimmed) entries.splice(0, entries.length - boundedLimit);
      index = -1;
      draft = undefined;
      persist(trimmed ? undefined : entry);
    },
    step(direction, currentDraft) {
      if (!entries.length) return undefined;
      if (index === -1) {
        draft = normalizeEntry(currentDraft) ?? emptyEntry();
        index = entries.length;
      }
      index += direction;
      if (index >= entries.length) {
        index = -1;
        const restored = draft;
        draft = undefined;
        return restored ? structuredClone(restored) : undefined;
      }
      if (index < 0) index = 0;
      const entry = entries[index];
      return entry ? structuredClone(entry) : undefined;
    },
    reset() {
      index = -1;
      draft = undefined;
    },
    isNavigating: () => index !== -1,
    entries: () => entries.map((entry) => structuredClone(entry)),
  };
}

function readHistory(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
