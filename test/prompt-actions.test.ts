import assert from "node:assert/strict";
import test from "node:test";
import {
  createTuiPromptActions,
  type TuiPromptActionsOptions,
} from "../src/tui/solid/controllers/prompt-actions.js";

test("prompt completion replaces the active token and advances the selected item", () => {
  let value = "@fi";
  let completion: TuiPromptActionsOptions["completion"] extends () => infer T ? T : never;
  let cursor = 3;
  let editorValue = "";
  let editorCursor = -1;
  let error: string | undefined;
  const candidates = {
    start: 0,
    end: 3,
    items: ["@file.ts", "@find.ts"],
    index: 0,
    kind: "file" as const,
  };
  const actions = createTuiPromptActions({
    input: () => value,
    setInput: (next) => { value = typeof next === "function" ? next(value) : next; },
    completion: () => completion,
    setCompletion: (next) => { completion = typeof next === "function" ? next(completion) : next; },
    composer: () => ({
      getCursorOffset: () => cursor,
      setText: (next, offset) => {
        editorValue = next;
        editorCursor = offset ?? next.length;
        cursor = editorCursor;
      },
    }),
    computeCompletion: () => candidates,
    setError: (next) => { error = typeof next === "function" ? next(error) : next; },
    directory: "/workspace/project",
    renderer: { suspend: () => undefined, resume: () => undefined },
  } as unknown as TuiPromptActionsOptions);

  actions.acceptCompletion();
  assert.equal(value, "@file.ts");
  assert.equal(editorValue, "@file.ts");
  assert.equal(editorCursor, 8);

  actions.acceptCompletion(1);
  assert.equal(value, "@find.ts");
  assert.equal(editorValue, "@find.ts");
  assert.equal(editorCursor, 8);
  assert.equal(error, undefined);
});
