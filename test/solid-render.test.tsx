import assert from "node:assert/strict";
import test from "node:test";
import { testRender } from "@opentui/solid";
import { jsx, jsxs } from "@opentui/solid/jsx-runtime";
import { getTheme } from "../src/tui/themes.js";
import { CompletionList } from "../src/tui/solid/components/completion-list.js";
import { ProviderAuthPrompt } from "../src/tui/solid/components/provider-auth-prompt.js";
import { StatusBar } from "../src/tui/solid/components/status-bar.js";

test("Solid TUI presentation components mount in the OpenTUI renderer", async () => {
  const colors = getTheme("default").colors;
  const setup = await testRender(
    () => jsxs("box", {
      flexDirection: "column",
      width: 100,
      height: 12,
      children: [
        jsx(StatusBar, { busy: true, activity: "Running tool…", agent: "build", model: "openai/gpt-4o", colors, onCancel: () => undefined }),
        jsx(ProviderAuthPrompt, { active: true, provider: "openai", secretLength: 24, colors }),
        jsx(CompletionList, {
          items: [{ item: "/model", index: 0 }, { item: "/models", index: 1 }],
          selectedIndex: 0,
          colors,
          onSelect: () => undefined,
        }),
      ],
    }),
    { width: 100, height: 12 },
  );

  try {
    await setup.renderOnce();
    assert.equal(setup.renderer.isDestroyed, false);
    setup.renderer.currentRenderBuffer.withBuffers((cells) => {
      const rendered = Array.from(cells.char).filter((value) => value > 0).length;
      assert.ok(rendered > 0);
    });
  } finally {
    setup.renderer.destroy();
  }
});
