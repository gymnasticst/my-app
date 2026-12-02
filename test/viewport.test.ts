import assert from "node:assert/strict";
import test from "node:test";
import type { SessionMessage } from "../src/core/session/model.js";
import { getTheme } from "../src/tui/themes.js";
import { buildTranscript, stripToolStatusIcon } from "../src/tui/viewport.js";

const theme = getTheme("codeagent");

function assistant(parts: SessionMessage["parts"]): SessionMessage {
  return {
    id: "message-test",
    sessionId: "session-test",
    role: "assistant",
    agent: "build",
    parts,
    createdAt: 1,
    completedAt: 2,
  };
}

function render(message: SessionMessage, options: Partial<Parameters<typeof buildTranscript>[1]> = {}): string {
  return buildTranscript([message], {
    width: 80,
    theme,
    expanded: false,
    showReasoning: true,
    ...options,
  }).map((line) => line.text).join("\n");
}

test("transcript uses the CodeAgent brand when an assistant agent is missing", () => {
  const message = { ...assistant([{ type: "text", text: "done" }]), agent: undefined };
  const rendered = render(message);
  assert.match(rendered, /◆ CodeAgent/);
});

test("native Markdown mode preserves complete blocks and streaming state", () => {
  const content = "## Heading\n\n- first item\n- second item\n\n| Check | Result |\n| --- | --- |\n| Build | Ready |\n\n```ts\nconst ready = true;\n```";
  const message = assistant([{ type: "text", text: content }]);
  const rendered = buildTranscript([message], {
    width: 80,
    theme,
    expanded: false,
    showReasoning: true,
    markdown: "rendered",
    streaming: true,
  });
  const markdown = rendered.find((row) => row.markdown);
  const source = render(message, { markdown: "source" });

  assert.equal(markdown?.kind, "content");
  assert.equal(markdown?.markdown, content + "▌");
  assert.equal(markdown?.markdownStreaming, true);
  assert.match(source, /## Heading/);
  assert.match(source, /- first item/);
});

test("transcript verbosity controls visible tool output", () => {
  const output = Array.from({ length: 30 }, (_, index) => "line-" + index).join("\n");
  const message = assistant([{
    type: "tool",
    callId: "tool-call",
    name: "bash",
    input: { command: "npm test" },
    status: "completed",
    output,
  }]);

  const low = render(message, { verbosity: "low" });
  const medium = render(message, { verbosity: "medium" });
  const high = render(message, { verbosity: "high" });

  assert.match(low, /line-0/);
  assert.doesNotMatch(low, /line-3/);
  assert.match(medium, /line-5/);
  assert.doesNotMatch(medium, /line-7/);
  assert.match(high, /line-20/);
});

test("transcript tool grouping combines consecutive read and search operations", () => {
  const message = assistant([
    {
      type: "tool",
      callId: "read-1",
      name: "read",
      input: { filePath: "src/main.ts" },
      status: "completed",
      output: "file contents",
    },
    {
      type: "tool",
      callId: "grep-1",
      name: "grep",
      input: { pattern: "TODO" },
      status: "completed",
      output: "src/main.ts:1: TODO",
    },
  ]);

  const grouped = render(message, { grouping: "auto" });
  const separate = render(message, { grouping: "none" });

  assert.match(grouped, /2 file and search operations/);
  const rows = buildTranscript([message], { width: 80, theme, expanded: false, showReasoning: true, grouping: "auto" });
  assert.equal(rows.find((row) => row.kind === "tool-group")?.messageId, message.id);
  assert.equal(rows.find((row) => row.kind === "tool" && row.partId === "read-1")?.status, "completed");
  assert.ok(rows.every((row) => typeof row.id === "string" && row.id.length > 0));
  assert.match(grouped, /read src\/main.ts/);
  assert.match(grouped, /grep TODO/);
  assert.doesNotMatch(separate, /2 file and search operations/);
});


test("transcript image previews respect the session preference", () => {
  const message: SessionMessage = {
    id: "message-image",
    sessionId: "session-test",
    role: "user",
    parts: [{ type: "image", mediaType: "image/png", data: "", path: "assets/mock.png" }],
    createdAt: 1,
  };
  const hidden = render(message, { imagePreview: false });
  const shown = render(message, { imagePreview: true });
  assert.doesNotMatch(hidden, /assets\/mock\.png/);
  assert.match(shown, /assets\/mock\.png/);
});

test("transcript throughput footer uses persisted token usage and message duration", () => {
  const message: SessionMessage = {
    id: "message-usage",
    sessionId: "session-test",
    role: "assistant",
    parts: [{ type: "text", text: "done" }],
    usage: { input: 40, output: 100 },
    createdAt: 1_000,
    completedAt: 3_000,
  };
  const hidden = render(message, { tps: false });
  const shown = render(message, { tps: true });
  assert.doesNotMatch(hidden, /tokens\/s/);
  assert.match(shown, /50 tokens\/s/);
  assert.match(shown, /100 output tokens/);
});


test("semantic tool labels remove the leading status glyph exactly once", () => {
  assert.equal(stripToolStatusIcon("  ✓ read src/main.ts"), "read src/main.ts");
  assert.equal(stripToolStatusIcon("◐ bash npm test"), "bash npm test");
  assert.equal(stripToolStatusIcon("read src/main.ts"), "read src/main.ts");
});

test("transcript rows retain message ownership and role for message-level rendering", () => {
  const user: SessionMessage = {
    id: "message-user",
    sessionId: "session-test",
    role: "user",
    parts: [{ type: "text", text: "Inspect this change" }],
    createdAt: 1,
  };
  const response = assistant([
    { type: "text", text: "I will inspect it." },
    {
      type: "tool",
      callId: "tool-inspect",
      name: "read",
      input: { filePath: "src/main.ts" },
      status: "completed",
      output: "source",
    },
  ]);
  response.id = "message-assistant";

  const rows = buildTranscript([user, response], {
    width: 80,
    theme,
    expanded: false,
    showReasoning: true,
  });
  const userRows = rows.filter((row) => row.messageId === user.id);
  const assistantRows = rows.filter((row) => row.messageId === response.id);

  assert.ok(userRows.length > 0);
  assert.ok(assistantRows.length > 0);
  assert.ok(userRows.every((row) => row.role === "user"));
  assert.ok(assistantRows.every((row) => row.role === "assistant"));
});
