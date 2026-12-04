import assert from "node:assert/strict";
import test from "node:test";
import { testRender } from "@opentui/solid";
import { jsx, jsxs } from "@opentui/solid/jsx-runtime";
import { getTheme } from "../src/tui/themes.js";
import { CompletionList } from "../src/tui/solid/components/completion-list.js";
import { Dialog, DialogLayout } from "../src/tui/solid/ui/dialog.js";
import { DialogSelect } from "../src/tui/solid/ui/dialog-select.js";
import { StatusBar } from "../src/tui/solid/components/status-bar.js";
import { TranscriptViewport } from "../src/tui/solid/components/transcript-viewport.js";
import { SessionInfoSidebar } from "../src/tui/solid/components/session-info-sidebar.js";

test("Solid TUI presentation components mount in the OpenTUI renderer", async () => {
  const colors = getTheme("default").colors;
  const setup = await testRender(
    () => jsxs("box", {
      flexDirection: "column",
      width: 100,
      height: 12,
      children: [
        jsx(StatusBar, { busy: true, activity: "Running tool…", agent: "build", model: "openai/gpt-4o", colors, onCancel: () => undefined, onSelectAgent: () => undefined, onSelectModel: () => undefined }),
        jsx(Dialog, {
          width: 72,
          height: 10,
          backgroundColor: colors.bg,
          onClose: () => undefined,
          children: jsx(DialogLayout, {
            title: "API key · openai",
            description: "Credentials are stored in the local auth store.",
            footer: "Enter: save securely · Esc: cancel",
            accentColor: colors.accent,
            mutedColor: colors.dim,
            onClose: () => undefined,
            children: jsx(DialogSelect, {
              options: [
                { value: "openai/gpt-4.1", label: "GPT-4.1", hint: "OpenAI" },
                { value: "anthropic/claude-sonnet", label: "Claude Sonnet", hint: "Anthropic" },
              ],
              query: "",
              selectedIndex: 0,
              height: 4,
              colors,
              onQueryChange: () => undefined,
              onIndexChange: () => undefined,
              onSelect: () => undefined,
            }),
          }),
        }),
        jsx(CompletionList, {
          items: [{ item: "/model", index: 0 }, { item: "/models", index: 1 }],
          selectedIndex: 0,
          colors,
          onSelect: () => undefined,
        }),
        jsx(SessionInfoSidebar, {
          width: 42,
          height: 8,
          activeSession: { id: "session-0", title: "Solid session", directory: "/project", agent: "build", model: "openai/gpt-4o", createdAt: 1, updatedAt: 2 },
          messages: [{ id: "message-1", sessionId: "session-0", role: "user", parts: [{ type: "text", text: "Inspect this project" }], createdAt: 1, usage: { input: 120, output: 24 } }],
          todos: [{ content: "Inspect repository", status: "in_progress" }],
          goal: { objective: "Ship a reliable TUI", status: "active", createdAt: 1, updatedAt: 2 },
          busy: true,
          colors,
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


test("transcript viewport updates session scroll state from native mouse-wheel input", async () => {
  const colors = getTheme("default").colors;
  const lines = Array.from({ length: 30 }, (_, index) => ({ text: "transcript line " + index }));
  let scrollOffset = 0;
  const setup = await testRender(
    () => jsx(TranscriptViewport, {
      height: 6,
      lines,
      totalLines: lines.length,
      scrollOffset,
      showScrollbar: true,
      colors,
      onScrollOffsetChange: (next) => { scrollOffset = next; },
    }),
    { width: 60, height: 6 },
  );

  try {
    await setup.renderOnce();
    await setup.mockMouse.scroll(20, 3, "up");
    await setup.renderOnce();
    assert.ok(scrollOffset > 0, "scrolling upward should move away from the latest transcript lines");
  } finally {
    setup.renderer.destroy();
  }
});
