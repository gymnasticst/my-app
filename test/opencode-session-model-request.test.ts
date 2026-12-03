import assert from "node:assert/strict";
import test from "node:test";
import * as AIRuntime from "../packages/core/src/ai-runtime.js";
import * as SessionModelRequest from "../packages/core/src/session/model-request.js";
import * as ModelSchema from "../packages/schema/src/model.js";
import * as ProviderSchema from "../packages/schema/src/provider.js";
import * as SessionMessage from "../packages/schema/src/session-message.js";

const api: AIRuntime.EffectAPI = {
  Message: {
    make: (input) => ({ kind: "message", ...input }),
    tool: (part) => ({ kind: "tool-message", part }),
    system: (text) => ({ kind: "system-message", text }),
    effort: (input = {}) => ({ kind: "effort-message", ...input }),
  },
  Media: { base64: (data, mime) => ({ type: "media", data, mime }) },
  ReasoningEfforts: ["low", "medium", "high"],
  ToolCallPart: { make: (input) => ({ type: "tool-call", ...input }) },
  ToolResultPart: { make: (input) => ({ type: "tool-result", ...input }) },
  TextPart: { make: (text) => ({ type: "text", text }) },
  SystemPart: { make: (text, options = {}) => ({ type: "text", text, ...options }) },
};

const providerID = ProviderSchema.ID.make("openai");
const modelID = ModelSchema.ID.make("gpt-4o");
const modelRef = ModelSchema.Ref.make({ providerID, id: modelID });
const created = new Date("2026-12-03T12:00:00.000Z");

test("output limit respects catalog limits and caps extreme provider values", () => {
  assert.equal(SessionModelRequest.outputLimit({ context: 100_000, output: 40_000 }), 40_000);
  assert.equal(SessionModelRequest.outputLimit({ context: 100_000, output: 400_000 }), 256_000);
  assert.equal(SessionModelRequest.outputLimit({ context: 0, output: 0 }), 32_000);
});

test("output limit fits measured and estimated prompt tokens with a safety margin", () => {
  assert.equal(
    SessionModelRequest.outputLimit(
      { context: 100_000, output: 20_000 },
      { measured: 30_000, estimated: 50_000 },
    ),
    12_500,
  );
  assert.equal(
    SessionModelRequest.outputLimit(
      { context: 10_000, output: 20_000 },
      { measured: 20_000, estimated: 10_000 },
    ),
    1_024,
  );
});

test("base transcript builds system parts and canonical messages with hook metadata", () => {
  const message = {
    id: SessionMessage.ID.create(),
    type: "user",
    text: "Inspect the project",
    files: [],
    skills: [],
    metadata: { source: "prompt-hook" },
    time: { created },
  } as SessionMessage.Info;

  const transcript = SessionModelRequest.baseTranscript(api, {
    agent: { system: "" },
    model: {
      ref: modelRef,
      provider: "openai",
      route: { providerMetadataKey: "openai-native" },
    },
    toolNames: ["read", "bash"],
    initial: ["Follow repository instructions"],
    messages: [message],
    systemPrompt: (tools) => `System prompt for: ${tools.join(", ")}`,
    joinInstructions: (initial) => initial.join("\n"),
  });

  assert.equal(transcript.providerMetadataKey, "openai-native");
  assert.deepEqual(transcript.system, [
    { type: "text", text: "System prompt for: read, bash" },
    {
      type: "text",
      text: "Follow repository instructions",
      metadata: { experimental: { instructions: ["Follow repository instructions"] } },
    },
  ]);
  assert.deepEqual(transcript.messages, [{
    kind: "message",
    id: message.id,
    role: "user",
    content: [{ type: "text", text: "Inspect the project" }],
    metadata: { source: "prompt-hook" },
  }]);
});

test("base transcript uses the model provider when no route metadata key exists", () => {
  const transcript = SessionModelRequest.baseTranscript(api, {
    agent: { system: "Agent system" },
    model: { ref: modelRef, provider: "openai" },
    toolNames: [],
    initial: [],
    messages: [],
    systemPrompt: () => "unused",
    joinInstructions: () => "",
  });
  assert.equal(transcript.providerMetadataKey, "openai");
  assert.deepEqual(transcript.system, [{ type: "text", text: "Agent system" }]);
  assert.deepEqual(transcript.messages, []);
});

test("unsupported model media is replaced with an explicit user-facing explanation", () => {
  const message = {
    role: "user",
    content: [{
      type: "media",
      media: {
        mediaType: "image/png",
        source: { type: "base64", data: "aGVsbG8=" },
      },
      filename: "diagram.png",
    }],
  };
  const result = SessionModelRequest.unsupportedParts(
    api,
    [message],
    { input: [] } as ModelSchema.Capabilities,
    "openai",
  );
  assert.deepEqual((result[0] as { content: unknown[] }).content, [{
    type: "text",
    text: 'ERROR: Cannot read "diagram.png" (this model does not support image input). Inform the user.',
  }]);
});

test("xAI image compatibility rejects GIF even when image input is supported", () => {
  const message = {
    role: "user",
    content: [{
      type: "media",
      media: {
        mediaType: "image/gif",
        source: { type: "base64", data: "R0lGODlh" },
      },
    }],
  };
  const result = SessionModelRequest.unsupportedParts(
    api,
    [message],
    { input: ["image"] } as ModelSchema.Capabilities,
    "xai",
  );
  const text = ((result[0] as { content: Array<{ text?: string }> }).content[0])?.text;
  assert.match(text ?? "", /does not support image\/gif input/);
});

test("unsupported file media inside tool results becomes a text explanation", () => {
  const message = {
    role: "tool",
    content: [{
      type: "tool-result",
      result: {
        type: "content",
        value: [{ type: "file", mime: "application/pdf", name: "report.pdf", uri: "/tmp/report.pdf" }],
      },
    }],
  };
  const result = SessionModelRequest.unsupportedParts(
    api,
    [message],
    { input: ["text"] } as ModelSchema.Capabilities,
  );
  const tool = (result[0] as { content: Array<{ result: { value: unknown[] } }> }).content[0];
  assert.deepEqual(tool?.result.value, [{
    type: "text",
    text: 'ERROR: Cannot read "report.pdf" (this model does not support pdf input). Inform the user.',
  }]);
});

test("image budgeting removes the oldest inline images and keeps the recent tail", () => {
  const image = (byteLength: number) => ({
    type: "media",
    media: {
      mediaType: "image/png",
      source: { type: "bytes", data: { byteLength } },
    },
  });
  const first = { role: "user", content: [image(14 * 1024 * 1024)] };
  const second = { role: "user", content: [image(10 * 1024 * 1024)] };
  const result = SessionModelRequest.boundImages(api, [first, second]);
  const firstContent = (result[0] as { content: Array<{ text?: string }> }).content;
  const secondContent = (result[1] as { content: unknown[] }).content;
  assert.equal(firstContent[0]?.text, SessionModelRequest.IMAGE_REMOVED);
  assert.deepEqual(secondContent, second.content);
});

