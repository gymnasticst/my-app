export interface PromptHistoryController {
  add(prompt: string): void;
  step(direction: -1 | 1, currentDraft: string): string | undefined;
  reset(): void;
  isNavigating(): boolean;
}

/** Framework-neutral prompt history with draft restoration and bounded memory. */
export function createPromptHistoryController(limit = 200): PromptHistoryController {
  const entries: string[] = [];
  let index = -1;
  let draft = "";

  return {
    add(prompt) {
      const value = prompt.trim();
      if (!value) return;
      const previous = entries.indexOf(value);
      if (previous >= 0) entries.splice(previous, 1);
      entries.push(value);
      if (entries.length > limit) entries.splice(0, entries.length - limit);
      index = -1;
      draft = "";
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
  };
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
