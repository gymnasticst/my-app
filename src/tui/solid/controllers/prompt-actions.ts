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
    const index = forcedIndex ?? (current ? (state.index + direction + state.items.length) % state.items.length : 0);
    const item = state.items[index];
    if (!item) return;
    const value = options.input();
    const next = value.slice(0, state.start) + item + value.slice(state.end);
    const position = state.start + item.length;
    options.setCompletion({ ...state, index, end: position });
    options.setInput(next);
    options.composer()?.setText(next, position);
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

  return { acceptCompletion, openPromptEditor };
}
