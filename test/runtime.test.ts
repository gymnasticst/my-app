import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { AgentRuntime, type AgentEvent } from "../src/core/agent/runtime.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { OpenAIProvider } from "../src/core/providers/openai.js";
import type { ProviderCoreRuntime } from "../src/core/providers/provider-core-runtime.js";
import type { ProviderModel, StreamRequest } from "../src/core/providers/types.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import {
  finishChunk,
  mockConfig,
  openSse,
  sseDone,
  startMockProvider,
  tempProject,
  textChunk,
  toolCallChunks,
} from "./helpers.js";


function createMockProviderCore(baseURL = "http://127.0.0.1:1"): ProviderCoreRuntime {
  const model: ProviderModel = {
    provider: "mock",
    id: "mock-1",
    ref: "mock/mock-1",
    name: "Mock model",
    contextLimit: 8192,
    outputLimit: 2048,
    toolCall: true,
    reasoning: false,
    attachment: false,
  };
  const catalogModel = {
    providerID: "mock",
    id: model.id,
    ref: model.ref,
    name: model.name,
    context: model.contextLimit,
    output: model.outputLimit,
    tools: model.toolCall,
    attachment: model.attachment,
    input: ["text"],
  };
  const adapter = new OpenAIProvider({
    id: "mock",
    baseURL: baseURL.endsWith("/v1") ? baseURL : baseURL + "/v1",
    apiKey: "test-key",
    maxRetries: 0,
  });
  return {
    listModels: async (providerID) => !providerID || providerID === "mock" ? [catalogModel] : [],
    hasModel: async (ref) => ref === model.ref,
    resolveModel: async (ref) => {
      if (ref !== model.ref) throw new Error("Model is not available: " + ref);
      return catalogModel;
    },
    disconnect: async () => false,
    listIntegrations: async () => [],
    stream: async () => undefined,
    streamProvider: async (input) => {
      for await (const event of adapter.stream({ ...input.request, model } as StreamRequest)) input.onEvent(event);
    },
    saveKey: async () => "test-credential",
    activateCredential: async () => undefined,
    removeCredential: async () => undefined,
    close: async () => undefined,
  };
}

test("agent loop: streams a split tool call, runs the write tool, persists the session", async (t) => {
  const project = tempProject({ "package.json": '{"name":"fixture"}\n' });
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const snapshots = new SnapshotStore(store, join(project.home, "snapshots"));

  const provider = await startMockProvider((request, res) => {
    openSse(res);
    const messages = Array.isArray(request.body?.messages) ? request.body.messages : [];
    const sawTool = messages.some((message: any) => message.role === "tool");
    if (!sawTool) {
      const args = JSON.stringify({ filePath: "notes.txt", content: "hello from the mock model\n" });
      for (const frame of toolCallChunks("call_write_1", "write", args, 3)) res.write(frame);
      for (const frame of [finishChunk("tool_calls"), sseDone()]) res.write(frame);
      res.end();
      return;
    }
    const toolMessage = messages.find((message: any) => message.role === "tool");
    const acknowledged = String(toolMessage?.content ?? "").trim().split("\n")[0] ?? "";
    res.write(textChunk("Wrote the file. "));
    res.write(textChunk(`Tool said: ${acknowledged}`));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());

  const config = ConfigSchema.parse(mockConfig(provider.baseURL));
  const providerCore = createMockProviderCore(provider.baseURL);
  const events: AgentEvent[] = [];
  const runtime = new AgentRuntime({
    config,
    directory: project.directory,
    store,
    snapshots,
    providerCore,
    autoApprove: true,
    onEvent: (event) => events.push(event),
  });

  const result = await runtime.run({ prompt: "create notes.txt" });

  assert.equal(result.error, undefined);
  assert.match(result.text, /Wrote the file\./);
  assert.match(result.text, /Tool said: Wrote \d+ bytes/);

  const written = join(project.directory, "notes.txt");
  assert.ok(existsSync(written), "write tool created notes.txt on disk");
  assert.equal(readFileSync(written, "utf8"), "hello from the mock model\n");

  const toolStarted = events.find((event) => event.type === "tool.started");
  assert.ok(toolStarted && toolStarted.type === "tool.started");
  assert.equal(toolStarted.part.name, "write");

  const messages = store.listMessages(result.sessionId);
  assert.ok(messages.length >= 2, `session persisted ${messages.length} messages`);
  const toolPart = messages
    .flatMap((message) => message.parts)
    .find((part) => part.type === "tool" && part.name === "write");
  assert.ok(toolPart && toolPart.type === "tool");
  assert.equal(toolPart.status, "completed");

  const session = store.getSession(result.sessionId);
  assert.ok(session, "session row exists");
  assert.equal(session?.directory, project.directory);

  assert.equal(provider.requests.length, 2, "one request for the tool call, one after the tool result");
  assert.deepEqual(
    provider.requests.map((request) => request.path),
    ["/v1/chat/completions", "/v1/chat/completions"],
  );
  assert.equal(provider.requests[0]?.headers.authorization, "Bearer test-key");

  await runtime.close({ store: false });
});

test("agent loop: resumes an existing session and keeps its transcript", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const snapshots = new SnapshotStore(store, join(project.home, "snapshots"));

  const provider = await startMockProvider((_request, res) => {
    openSse(res);
    res.write(textChunk("second turn"));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());

  const config = ConfigSchema.parse(mockConfig(provider.baseURL));
  const runtime = new AgentRuntime({
    config,
    directory: project.directory,
    store,
    snapshots,
    providerCore: createMockProviderCore(provider.baseURL),
    autoApprove: true,
  });

  const first = await runtime.run({ prompt: "first question" });
  const second = await runtime.run({ prompt: "second question", sessionId: first.sessionId, messageId: "user-message-sent" });
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(second.text, "second turn");

  const messages = store.listMessages(first.sessionId);
  const userTexts = messages
    .filter((message) => message.role === "user")
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "text")
    .map((part) => (part.type === "text" ? part.text : ""));
  assert.deepEqual(userTexts, ["first question", "second question"]);
  assert.equal(messages.find((message) => message.id === "user-message-sent")?.deliveryStatus, "sent");

  const sent = provider.requests[0]?.body?.messages ?? [];
  assert.ok(
    sent.some((message: any) => message.role === "system"),
    "system prompt is sent",
  );

  await runtime.close({ store: false });
});

test("agent loop: refuses to start without a configured model", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const config = ConfigSchema.parse({});
  const runtime = new AgentRuntime({
    config,
    directory: project.directory,
    store,
    snapshots: new SnapshotStore(store, join(project.home, "snapshots")),
    providerCore: createMockProviderCore(),
    autoApprove: true,
  });
  await assert.rejects(() => runtime.run({ prompt: "hello" }), /No model configured/);
  await runtime.close({ store: false });
});


test("side question uses session context without tools or persistent messages", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const provider = await startMockProvider((_request, res) => {
    openSse(res);
    res.write(textChunk("A side answer."));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());
  const config = ConfigSchema.parse(mockConfig(provider.baseURL));
  const session = store.createSession({ directory: project.directory, model: "mock/mock-1" });
  store.appendMessage({
    id: "history-user",
    sessionId: session.id,
    role: "user",
    parts: [{ type: "text", text: "Earlier conversation context" }],
    createdAt: Date.now(),
  });
  const runtime = new AgentRuntime({
    config,
    directory: project.directory,
    store,
    snapshots: new SnapshotStore(store, join(project.home, "snapshots")),
    providerCore: createMockProviderCore(provider.baseURL),
  });
  const before = store.countMessages(session.id);
  const answer = await runtime.askSideQuestion({ sessionId: session.id, prompt: "A quick side question" });
  assert.equal(answer, "A side answer.");
  assert.equal(store.countMessages(session.id), before);
  const request = provider.requests[0]?.body;
  assert.equal(request?.tools, undefined);
  const messages = request?.messages as Array<{ role: string; content: string }>;
  assert.ok(messages.some((message) => message.content.includes("Earlier conversation context")));
  assert.ok(messages.some((message) => message.content.includes("A quick side question")));
  await runtime.close({ store: false });
});


test("user shell command executes through the permissioned bash tool and persists streamed output", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const config = ConfigSchema.parse({});
  const session = store.createSession({ directory: project.directory, agent: "build" });
  const events: AgentEvent[] = [];
  const runtime = new AgentRuntime({
    config,
    directory: project.directory,
    store,
    snapshots: new SnapshotStore(store, join(project.home, "snapshots")),
    providerCore: createMockProviderCore(),
    autoApprove: true,
  });

  const result = await runtime.runShellCommand({
    sessionId: session.id,
    command: "printf 'shell-mode-output'",
    onEvent: (event) => events.push(event),
  });
  assert.match(result.text, /shell-mode-output/);
  assert.equal(result.error, undefined);
  const message = store.listMessages(session.id).at(-1);
  assert.equal(message?.role, "assistant");
  const part = message?.parts.find((item) => item.type === "tool");
  assert.ok(part && part.type === "tool");
  assert.equal(part.name, "bash");
  assert.equal(part.status, "completed");
  assert.match(part.output ?? "", /shell-mode-output/);
  assert.ok(events.some((event) => event.type === "tool.started"));
  assert.ok(events.some((event) => event.type === "tool.output"));
  assert.ok(events.some((event) => event.type === "tool.updated"));
  assert.ok(events.some((event) => event.type === "message.completed"));
  await runtime.close({ store: false });
});

test("user shell command respects bash permissions and records a denied tool part", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const config = ConfigSchema.parse({});
  const session = store.createSession({ directory: project.directory, agent: "build" });
  const runtime = new AgentRuntime({
    config,
    directory: project.directory,
    store,
    snapshots: new SnapshotStore(store, join(project.home, "snapshots")),
    providers: new ProviderRegistry(config, {}),
  });

  const result = await runtime.runShellCommand({
    sessionId: session.id,
    command: "touch should-not-exist",
  });
  assert.equal(result.error, undefined);
  assert.match(result.text, /Permission denied/);
  assert.equal(existsSync(join(project.directory, "should-not-exist")), false);
  const message = store.listMessages(session.id).at(-1);
  const part = message?.parts.find((item) => item.type === "tool");
  assert.ok(part && part.type === "tool");
  assert.equal(part.status, "denied");
  await runtime.close({ store: false });
});
