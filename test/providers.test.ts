import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { credentialSource, envKeyName, resolveApiKey, saveCredential } from "../src/core/auth/store.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { discoverConfiguredProviderModels } from "../src/core/providers/custom.js";
import { OpenAIProvider } from "../src/core/providers/openai.js";
import { AnthropicProvider } from "../src/core/providers/anthropic.js";
import type { ProviderEvent, ProviderModel, StreamRequest } from "../src/core/providers/types.js";
import { resetPathsCache } from "../src/util/paths.js";

function useTemporaryHome(t: { after(callback: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "codeagent-provider-test-"));
  const previous = process.env.CODEAGENT_HOME;
  process.env.CODEAGENT_HOME = root;
  resetPathsCache();
  t.after(() => {
    if (previous === undefined) delete process.env.CODEAGENT_HOME;
    else process.env.CODEAGENT_HOME = previous;
    resetPathsCache();
    rmSync(root, { recursive: true, force: true });
  });
}


test("Anthropic adapter sends native Messages API requests and parses streamed output", async () => {
  let requestURL = "";
  let requestHeaders = new Headers();
  let requestBody: Record<string, unknown> = {};
  const provider = new AnthropicProvider({
    id: "anthropic",
    baseURL: "https://api.anthropic.com/v1",
    apiKey: "anthropic-secret",
    fetchImpl: async (input, init) => {
      requestURL = String(input);
      requestHeaders = new Headers(init?.headers);
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const frames = [
        { type: "message_start", message: { usage: { input_tokens: 11 } } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Anthropic response" } },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } },
        { type: "message_stop" },
      ].map((event) => "data: " + JSON.stringify(event) + "\n\n").join("");
      return new Response(frames, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const model: ProviderModel = {
    provider: "anthropic",
    id: "claude-sonnet-test",
    ref: "anthropic/claude-sonnet-test",
    name: "Claude Sonnet Test",
    contextLimit: 200000,
    outputLimit: 8192,
    toolCall: true,
    reasoning: true,
    attachment: true,
  };
  const request: StreamRequest = {
    model,
    system: "Follow the project rules.",
    messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
    tools: [],
  };
  const events: ProviderEvent[] = [];
  for await (const event of provider.stream(request)) events.push(event);

  assert.equal(requestURL, "https://api.anthropic.com/v1/messages");
  assert.equal(requestHeaders.get("x-api-key"), "anthropic-secret");
  assert.equal(requestHeaders.get("anthropic-version"), "2023-06-01");
  assert.equal(requestBody.model, "claude-sonnet-test");
  assert.equal(requestBody.max_tokens, 8192);
  assert.equal(requestBody.system, "Follow the project rules.");
  assert.deepEqual(events, [
    { type: "text", text: "Anthropic response" },
    { type: "usage", input: 11, output: 7 },
    { type: "finish", reason: "end_turn" },
  ]);
});

test("OpenAI adapter fetches authenticated model IDs and normalizes duplicates", async () => {
  const calls: Array<{ url: string; authorization: string | undefined }> = [];
  const provider = new OpenAIProvider({
    id: "mock",
    baseURL: "https://provider.example/v1",
    apiKey: "test-secret",
    fetchImpl: async (input, init) => {
      calls.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization") ?? undefined,
      });
      return Response.json({ data: [{ id: "model-b" }, { id: "model-a" }, { id: "model-a" }] });
    },
  });
  assert.deepEqual(await provider.listModels(), ["model-a", "model-b"]);
  assert.deepEqual(calls, [{
    url: "https://provider.example/v1/models",
    authorization: "Bearer test-secret",
  }]);
});

test("model listing reports authentication response details", async () => {
  const provider = new OpenAIProvider({
    id: "mock",
    baseURL: "https://provider.example/v1",
    apiKey: "bad-key",
    fetchImpl: async () => Response.json(
      { error: { message: "invalid API key supplied" } },
      { status: 401 },
    ),
  });
  await assert.rejects(provider.listModels(), /authentication failed \(401\)/i);
});

test("model listing accepts an abort signal for bounded requests", async () => {
  const provider = new OpenAIProvider({
    id: "mock",
    baseURL: "https://provider.example/v1",
    apiKey: "test-secret",
    fetchImpl: async (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  });
  await assert.rejects(provider.listModels(AbortSignal.timeout(5)), /timed out|abort/i);
});

test("provider credentials saved by the TUI are immediately resolvable and environment keys take precedence", (t) => {
  useTemporaryHome(t);
  const variable = envKeyName("mock");
  const previous = process.env[variable];
  delete process.env[variable];
  t.after(() => {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
  });

  saveCredential("mock", "stored-secret");
  assert.equal(resolveApiKey({ provider: "mock" }), "stored-secret");
  assert.equal(credentialSource({ provider: "mock" }), "auth.json");

  process.env[variable] = "environment-secret";
  assert.equal(resolveApiKey({ provider: "mock" }), "environment-secret");
  assert.equal(credentialSource({ provider: "mock" }), "env:" + variable);
});

test("model discovery reports network failures with the provider endpoint", async () => {
  const provider = new OpenAIProvider({
    id: "mock",
    baseURL: "https://provider.example/v1",
    apiKey: "test-secret",
    fetchImpl: async () => { throw new TypeError("fetch failed"); },
  });
  await assert.rejects(
    provider.listModels(),
    /could not reach https:\/\/provider\.example\/v1 while listing models: fetch failed/i,
  );
});


test("Anthropic model discovery uses models.dev instead of the unsupported /models endpoint", async (t) => {
  useTemporaryHome(t);
  const config = ConfigSchema.parse({});
  const requests: string[] = [];
  const models = await discoverConfiguredProviderModels(config, "anthropic", "anthropic-secret", async (input) => {
    requests.push(String(input));
    return Response.json({
      anthropic: {
        id: "anthropic",
        name: "Anthropic",
        env: ["ANTHROPIC_API_KEY"],
        models: {
          "claude-sonnet-test": {
            id: "claude-sonnet-test",
            name: "Claude Sonnet Test",
            type: "chat",
            modalities: { input: ["text", "image"], output: ["text"] },
            capabilities: { tools: { supported: true } },
            limit: { context: 200000, output: 8192 },
            api: {
              messages: {
                base_url: "https://api.anthropic.com",
                sdk: { opencodeai: "@opencode/ai/providers/anthropic" },
              },
            },
          },
        },
      },
    });
  });
  assert.deepEqual(models, ["claude-sonnet-test"]);
  assert.deepEqual(requests, ["https://models.dev/api.json?type=all"]);
  assert.equal(config.provider?.anthropic?.api, "anthropic");
  assert.equal(config.provider?.anthropic?.models?.["claude-sonnet-test"]?.package, "@opencode/ai/providers/anthropic");
});
