import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { credentialSource, envKeyName, resolveApiKey, saveCredential } from "../src/core/auth/store.js";
import { OpenAIProvider } from "../src/core/providers/openai.js";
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
