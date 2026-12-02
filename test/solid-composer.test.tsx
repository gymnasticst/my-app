import assert from "node:assert/strict";
import test from "node:test";
import { createComponent, testRender } from "@opentui/solid";
import { getTheme } from "../src/tui/themes.js";
import { PromptComposer } from "../src/tui/solid/components/composer.js";

test("prompt composer focuses its textarea when mounted", async () => {
  let focused = false;
  const setup = await testRender(
    () => createComponent(PromptComposer, {
      height: 4,
      borderColor: getTheme("codeagent").colors.border,
      colors: getTheme("codeagent").colors,
      onReady: (handle) => {
        focused = handle?.isFocused() ?? false;
      },
    }),
    { width: 100, height: 12 },
  );

  try {
    await setup.renderOnce();
    assert.equal(focused, true);
  } finally {
    setup.renderer.destroy();
  }
});
