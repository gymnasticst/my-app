import assert from "node:assert/strict";
import test from "node:test";
import * as AIRuntime from "../packages/core/src/ai-runtime.js";
import * as SessionToLLMMessage from "../packages/core/src/session/runner/to-llm-message.js";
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
};

const providerID = ProviderSchema.ID.make("openai");
const modelID = ModelSchema.ID.make("gpt-4o");
const model = ModelSchema.Ref.make({ providerID, id: modelID });
const created = new Date("2026-12-03T12:00:00.000Z");

test("session transcript converts user text, skill context and text attachments", () => {
  const message = {
    id: SessionMessage.ID.create(),
    type: "user",
    text: "Review this file",
    files: [{
      data: Buffer.from("const answer = 42;").toString("base64"),
      mime: "text/plain",
      source: { type: "inline" },
      name: "answer.ts",
    }],
    skills: [{ name: "review", text: "Review carefully" }],
    time: { created },
  } as SessionMessage.Info;

  const result = SessionToLLMMessage.toLLMMessages(api, [message], model);
  assert.deepEqual(result, [{
    kind: "message",
    id: message.id,
    role: "user",
    content: [
      { type: "text", text: "Review carefully" },
      { type: "text", text: "Review this file" },
      {
        type: "text",
        text: "\n\nAttached file: answer.ts\n\nconst answer = 42;",
      },
    ],
  }]);
});

test("assistant tool calls preserve provider metadata only within the producing model", () => {
  const message = {
    id: SessionMessage.ID.create(),
    type: "assistant",
    agent: "build",
    model: { providerID, id: modelID },
    content: [{
      type: "tool",
      id: "call-1",
      name: "bash",
      executed: true,
      native: { signature: "provider-signature" },
      state: {
        status: "completed",
        input: { command: "pwd" },
        content: [{ type: "text", text: "/workspace" }],
        metadata: {},
      },
      time: { created, ran: created, completed: created },
    }],
    finish: "tool-calls",
    time: { created, completed: created },
  } as SessionMessage.Info;

  const sameModel = SessionToLLMMessage.toLLMMessages(api, [message], model);
  const sameContent = (sameModel[0] as { content: unknown[] }).content;
  assert.deepEqual(sameContent, [
    {
      type: "tool-call",
      id: "call-1",
      name: "bash",
      input: { command: "pwd" },
      providerExecuted: true,
      providerMetadata: { openai: { signature: "provider-signature" } },
    },
    {
      type: "tool-result",
      id: "call-1",
      name: "bash",
      result: { type: "text", value: "/workspace" },
      providerExecuted: true,
      providerMetadata: { openai: { signature: "provider-signature" } },
    },
  ]);

  const otherModel = ModelSchema.Ref.make({
    providerID,
    id: ModelSchema.ID.make("gpt-4.1"),
  });
  const switched = SessionToLLMMessage.toLLMMessages(api, [message], otherModel);
  const switchedContent = (switched[0] as { content: Array<Record<string, unknown>> }).content;
  assert.equal(switchedContent[0]?.providerMetadata, undefined);
  assert.deepEqual(switchedContent[1]?.providerMetadata, {
    openai: { signature: "provider-signature" },
  });
});

test("model selection history emits effort changes only within the same model", () => {
  const message = {
    id: SessionMessage.ID.create(),
    type: "model-switched",
    model: { providerID, id: modelID, variant: "high" },
    previous: { providerID, id: modelID, variant: "low" },
    time: { created },
  } as SessionMessage.Info;

  assert.deepEqual(SessionToLLMMessage.toLLMMessages(api, [message], model), [
    { kind: "effort-message", effort: "high", previous: "low" },
  ]);
});

test("completed compaction restores summary, recent text, subagents and background work", () => {
  const message = {
    id: SessionMessage.ID.create(),
    type: "compaction",
    status: "completed",
    reason: "auto",
    summary: "Earlier discussion summary",
    metadata: {
      recent: "Recent assistant decision",
      subagents: [{ id: "ses_child", agent: "explore", title: "Find references", status: "running" }],
      background: [{
        kind: "shell",
        sessionID: "ses_parent",
        shellID: "shell-1",
        command: "npm test",
      }],
    },
    time: { created },
  } as SessionMessage.Info;

  const result = SessionToLLMMessage.toLLMMessages(api, [message], model);
  assert.equal(result.length, 1);
  const content = (result[0] as { content: string }).content;
  assert.match(content, /<conversation-checkpoint>/);
  assert.match(content, /Earlier discussion summary/);
  assert.match(content, /Recent assistant decision/);
  assert.match(content, /Find references/);
  assert.match(content, /npm test/);
});

test("native compaction replays its provider message window without rewriting it", () => {
  const window = [{ role: "user", content: [{ type: "text", text: "retained provider context" }] }];
  const message = {
    id: SessionMessage.ID.create(),
    type: "compaction",
    status: "completed",
    reason: "auto",
    summary: "Ignored when native window exists",
    native: { messages: window },
    time: { created },
  } as SessionMessage.Info;

  assert.deepEqual(SessionToLLMMessage.toLLMMessages(api, [message], model), window);
});
