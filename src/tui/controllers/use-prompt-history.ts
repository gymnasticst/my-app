import { useRef, useState } from "react";

interface PromptHistoryOptions {
  setInput: (value: string) => void;
  inputRef: { current: string };
  setCursor: (value: number) => void;
  cursorRef: { current: number };
  clearCompletion: () => void;
}

export interface PromptHistoryController {
  add: (prompt: string) => void;
  step: (delta: number) => void;
  index: number;
  isNavigating: () => boolean;
}

/** Owns prompt history, draft restoration, and previous/next navigation. */
export function usePromptHistory(options: PromptHistoryOptions): PromptHistoryController {
  const [entries, setEntries] = useState<string[]>([]);
  const [index, setIndex] = useState(-1);
  const indexRef = useRef(-1);
  const draftRef = useRef("");

  const add = (prompt: string) => {
    setEntries((previous) => [...previous.filter((entry) => entry !== prompt), prompt].slice(-200));
    indexRef.current = -1;
    setIndex(-1);
  };

  const step = (delta: number) => {
    if (!entries.length) return;

    let nextIndex = indexRef.current;
    if (nextIndex === -1) {
      draftRef.current = options.inputRef.current;
      nextIndex = entries.length;
    }
    nextIndex += delta;

    if (nextIndex >= entries.length) {
      indexRef.current = -1;
      setIndex(-1);
      options.setInput(draftRef.current);
      options.inputRef.current = draftRef.current;
      options.setCursor(draftRef.current.length);
      options.cursorRef.current = draftRef.current.length;
      return;
    }

    if (nextIndex < 0) nextIndex = 0;
    const value = entries[nextIndex] ?? "";
    indexRef.current = nextIndex;
    setIndex(nextIndex);
    options.setInput(value);
    options.inputRef.current = value;
    options.setCursor(value.length);
    options.cursorRef.current = value.length;
    options.clearCompletion();
  };

  return { add, step, index, isNavigating: () => indexRef.current !== -1 };
}
