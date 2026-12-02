import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { credentialSource, envKeyName, resolveApiKey, saveCredential } from "../src/core/auth/store.js";
import { ProviderRegistry } from "../src/core/providers/registry.js";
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

test("registry fetches authenticated model IDs and normalizes duplicates", async (t) => {
  useTemporaryHome(t);
  const calls: Array<{ url: string; authorization: string | undefined }> = [];
  const config = ConfigSchema.parse({
    provider: {
      mock: {
        api: "openai",
        options: { baseURL: "https://provider.example/v1", apiKey: "test-secret" },
      },
    },
  });
  const registry = new ProviderRegistry(config, {
    fetchImpl: async (input, init) => {
      calls.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization") ?? undefined,
      });
      return Response.json({ data: [{ id: "model-b" }, { id: "model-a" }, { id: "model-a" }] });
    },
  });

  const models = await registry.listModels("mock", { refresh: true });
  assert.deepEqual(models, ["model-a", "model-b"]);
  assert.deepEqual(calls, [{
    url: "https://provider.example/v1/models",
    authorization: "Bearer test-secret",
  }]);
});

test("model listing reports authentication response details", async (t) => {
  useTemporaryHome(t);
  const config = ConfigSchema.parse({
    provider: {
      mock: {
        api: "openai",
        options: { baseURL: "https://provider.example/v1", apiKey: "bad-key" },
      },
    },
  });
  const registry = new ProviderRegistry(config, {
    fetchImpl: async () => Response.json(
      { error: { message: "invalid API key supplied" } },
      { status: 401 },
    ),
  });

  await assert.rejects(
    registry.listModels("mock", { refresh: true }),
    /authentication failed \(401\)/i,
  );
});

test("model listing has a bounded timeout", async (t) => {
  useTemporaryHome(t);
  const config = ConfigSchema.parse({
    provider: {
      mock: {
        api: "openai",
        options: { baseURL: "https://provider.example/v1", apiKey: "test-secret" },
      },
    },
  });
  const registry = new ProviderRegistry(config, {
    fetchImpl: async (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  });

  await assert.rejects(
    registry.listModels("mock", { refresh: true, timeoutMs: 5 }),
    /timed out after 5ms/i,
  );
});

test("local providers do not require API keys", () => {
  const registry = new ProviderRegistry(ConfigSchema.parse({}));
  assert.equal(registry.info().find((provider) => provider.id === "ollama")?.local, true);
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


test("provider status includes models discovered and cached from the provider API", async (t) => {
  useTemporaryHome(t);
  const config = ConfigSchema.parse({
    provider: {
      mock: {
        api: "openai",
        options: { baseURL: "https://provider.example/v1", apiKey: "test-secret" },
      },
    },
  });
  const registry = new ProviderRegistry(config, {
    fetchImpl: async () => Response.json({ data: [{ id: "model-b" }, { id: "model-a" }] }),
  });

  await registry.listModels("mock", { refresh: true });
  assert.deepEqual(registry.info().find((provider) => provider.id === "mock")?.models, ["model-a", "model-b"]);
  assert.deepEqual(
    registry.configuredModels().map((model) => model.ref),
    ["mock/model-a", "mock/model-b"],
  );
});


test("model discovery reports network failures with the provider endpoint", async (t) => {
  useTemporaryHome(t);
  const registry = new ProviderRegistry(ConfigSchema.parse({
    provider: {
      mock: {
        api: "openai",
        options: { baseURL: "https://provider.example/v1", apiKey: "test-secret" },
      },
    },
  }), {
    fetchImpl: async () => { throw new TypeError("fetch failed"); },
  });

  await assert.rejects(
    registry.listModels("mock", { refresh: true }),
    /could not reach https:\/\/provider\.example\/v1 while listing models: fetch failed/i,
  );
});
