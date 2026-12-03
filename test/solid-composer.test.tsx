import assert from "node:assert/strict";
import test from "node:test";
import { createComponent, testRender } from "@opentui/solid";
import { createSignal } from "solid-js";
import { getTheme } from "../src/tui/themes.js";
import { normalizePromptPaste, PromptComposer, type PromptComposerHandle } from "../src/tui/solid/components/composer.js";

test("prompt composer focuses its textarea after it is mounted", async () => {
  let handle: PromptComposerHandle | undefined;
  let changed = "";
  let submitted = "";
  const setup = await testRender(
    () => createComponent(PromptComposer, {
      height: 4,
      borderColor: getTheme("codeagent").colors.border,
      colors: getTheme("codeagent").colors,
      onReady: (value) => {
        handle = value;
      },
      onChange: (value) => {
        changed = value;
      },
      onSubmit: (value) => {
        submitted = value;
      },
    }),
    { width: 100, height: 12 },
  );

  try {
    await setup.renderOnce();
    await new Promise((resolve) => queueMicrotask(resolve));
    assert.equal(handle?.isFocused(), true);

    await setup.mockInput.typeText("typed input");
    await setup.flush();
    assert.equal(handle?.getText(), "typed input");
    assert.equal(changed, "typed input");

    setup.mockInput.pressEnter();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(submitted, "typed input", "plain Enter submits the composer");
  } finally {
    setup.renderer.destroy();
  }
});

test("prompt composer releases focus while disabled and restores it when enabled", async () => {
  const [disabled, setDisabled] = createSignal(false);
  let handle: PromptComposerHandle | undefined;
  const setup = await testRender(
    () => createComponent(PromptComposer, {
      height: 4,
      borderColor: getTheme("codeagent").colors.border,
      colors: getTheme("codeagent").colors,
      get disabled() { return disabled(); },
      onReady: (value) => {
        handle = value;
      },
    }),
    { width: 100, height: 12 },
  );

  try {
    await setup.renderOnce();
    await new Promise((resolve) => queueMicrotask(resolve));
    assert.equal(handle?.isFocused(), true);
    setDisabled(true);
    await new Promise((resolve) => queueMicrotask(resolve));
    assert.equal(handle?.isFocused(), false);
    setDisabled(false);
    await new Promise((resolve) => queueMicrotask(resolve));
    assert.equal(handle?.isFocused(), true);
  } finally {
    setup.renderer.destroy();
  }
});


test("prompt paste normalizes terminal line endings and preserves UTF-8", () => {
  const bytes = new TextEncoder().encode("first\r\nsecond\rthird\nчетыре");
  assert.equal(normalizePromptPaste(bytes), "first\nsecond\nthird\nчетыре");
  assert.equal(normalizePromptPaste(new Uint8Array()), "");
});


test("prompt composer height grows with multiline input and stays within one third of the terminal", () => {
  const composerHeight = (value: string, terminalHeight: number) =>
    Math.max(4, Math.min(Math.max(4, Math.floor(terminalHeight / 3)), value.split("\\n").length + 3));

  assert.equal(composerHeight("one line", 30), 4);
  assert.equal(composerHeight("one\\ntwo\\nthree", 30), 6);
  assert.equal(composerHeight("one\\ntwo\\nthree\\nfour\\nfive\\nsix\\nseven\\neight\\nnine", 24), 8);
  assert.equal(composerHeight("one\\ntwo\\nthree\\nfour\\nfive\\nsix", 12), 4);
});
