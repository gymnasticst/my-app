import type { Accessor, Setter } from "solid-js";
import type { CompletionState } from "./completion.js";
import type { PromptComposerHandle } from "../components/composer.js";
import { openExternalEditor } from "../../editor.js";

export interface TuiPromptActionsOptions {
  input: Accessor<string>;
  setInput: Setter<string>;
  completion: Accessor<CompletionState | undefined>;
  setCompletion: Setter<CompletionState | undefined>;
  composer: Accessor<PromptComposerHandle | undefined>;
  computeCompletion(value: string, cursor: number): CompletionState | undefined;
  setError: Setter<string | undefined>;
  directory: string;
  renderer: {
    suspend(): Promise<void> | void;
    resume(): Promise<void> | void;
  };
}

export function createTuiPromptActions(options: TuiPromptActionsOptions) {
  const acceptCompletion = (direction = 1, forcedIndex?: number) => {
    const current = options.completion();
    const state = current ?? options.computeCompletion(
      options.input(),
      options.composer()?.getCursorOffset() ?? options.input().length,
    );
    if (!state || !state.items.length) return;
    const index = forcedIndex ?? current?.index ?? 0;
    const item = state.items[index];
    if (!item) return;
    const suffix = state.kind === "command" && !/\s$/.test(options.input()) ? " " : "";
    const value = options.input();
    const insertion = item + suffix;
    const next = value.slice(0, state.start) + insertion + value.slice(state.end);
    const position = state.start + insertion.length;
    options.setCompletion({ ...state, index, end: position });
    options.setInput(next);
    options.composer()?.setText(next, position);
  };

  const moveCompletion = (direction: -1 | 1) => {
    const current = options.completion();
    if (!current || current.items.length < 2) return false;
    options.setCompletion({
      ...current,
      index: (current.index + direction + current.items.length) % current.items.length,
    });
    return true;
  };

  const openPromptEditor = async () => {
    try {
      const value = await openExternalEditor({
        value: options.input(),
        cwd: options.directory,
        suspend: () => options.renderer.suspend(),
        resume: () => options.renderer.resume(),
      });
      options.setInput(value);
      options.composer()?.setText(value, value.length);
      options.setCompletion(options.computeCompletion(value, value.length));
      options.setError(undefined);
    } catch (cause) {
      options.setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return { acceptCompletion, moveCompletion, openPromptEditor };
}
