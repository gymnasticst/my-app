import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { readGlobalConfigFile } from "../src/core/config/loader.js";
import type { ProviderCoreRuntime } from "../src/core/providers/provider-core-runtime.js";
import { discoverCustomProviderModels, registerCustomProviderCore } from "../src/core/providers/custom.js";
import { appPaths, resetPathsCache } from "../src/util/paths.js";

function temporaryHome(t: { after(callback: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "codeagent-custom-provider-"));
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

function mockProviderCore(config: ReturnType<typeof ConfigSchema.parse>, modelIDs: string[]) {
  const calls: string[] = [];
  let secret: string | undefined;
  const runtime = {
    async listIntegrations() {
      const [id, entry] = Object.entries(config.provider ?? {})[0] ?? [];
      return entry && id ? [{ id, name: entry.name ?? id, methods: [], connections: [] }] : [];
    },
    async saveKey(_providerID: string, key: string) {
      secret = key;
      calls.push("save-key");
      return "credential-1";
    },
    async activateCredential(id: string) { calls.push("activate:" + id); },
    async listModels(providerID?: string) {
      return providerID && config.provider?.[providerID] ? modelIDs.map((id) => ({
        providerID, id, ref: providerID + "/" + id, name: id, context: 128000,
        output: 8192, tools: true, attachment: false, input: ["text"],
      })) : [];
    },
    async removeCredential(id: string) { calls.push("remove:" + id); },
  };
  return { runtime: runtime as unknown as ProviderCoreRuntime, calls, secret: () => secret };
}

test("custom provider discovers models and registers through Provider Core without writing its key to config", async (t) => {
  temporaryHome(t);
  const config = ConfigSchema.parse({});
  const input = {
    name: "My Gateway",
    baseURL: "https://gateway.example/v1/",
    apiKey: " private-token ",
  };
  const calls: string[] = [];
  const models = await discoverCustomProviderModels(input, async (url, init) => {
    calls.push(String(url));
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer private-token");
    return Response.json({ data: [{ id: "model-z" }, { id: "model-a" }] });
  });
  assert.deepEqual(models, ["model-a", "model-z"]);
  const mocked = mockProviderCore(config, models);
  const registered = await registerCustomProviderCore(config, mocked.runtime, input, models);
  assert.deepEqual(registered, { id: "my-gateway", name: "My Gateway", baseURL: "https://gateway.example/v1" });
  assert.deepEqual(mocked.calls, ["save-key", "activate:credential-1"]);
  assert.equal(mocked.secret(), "private-token");
  assert.deepEqual(calls, ["https://gateway.example/v1/models"]);

  const global = readGlobalConfigFile();
  const provider = (global.provider as Record<string, { options: { baseURL: string; apiKey?: string } }>)["my-gateway"];
  assert.equal(provider.options.baseURL, "https://gateway.example/v1");
  assert.equal(provider.options.apiKey, undefined);
  assert.equal(JSON.stringify(global).includes("private-token"), false);
  assert.equal(JSON.stringify(config).includes("private-token"), false);
  assert.equal(existsSync(appPaths().authPath), false);

  await assert.rejects(
    registerCustomProviderCore(config, mocked.runtime, {
      name: "MY GATEWAY", baseURL: "https://other.example/v1", apiKey: "replacement-token",
    }, models),
    /already exists/,
  );
  assert.equal(mocked.secret(), "private-token");
});

test("custom provider rejects invalid endpoints and reserved IDs", async (t) => {
  temporaryHome(t);
  const config = ConfigSchema.parse({});
  const mocked = mockProviderCore(config, ["model"]);
  const input = { name: "Custom", baseURL: "file:///etc/passwd", apiKey: "secret" };
  await assert.rejects(discoverCustomProviderModels(input), /HTTP\(S\)/);
  await assert.rejects(
    registerCustomProviderCore(config, mocked.runtime, { name: "OpenAI", baseURL: "https://example.com/v1", apiKey: "secret" }, ["model"]),
    /reserved/,
  );
  const localized = await registerCustomProviderCore(
    config, mocked.runtime, { name: "Провайдер", baseURL: "https://api.example.com/v1", apiKey: "secret" }, ["model"],
  );
  assert.equal(localized.id, "api");
});

test("custom provider discovery rejects an empty model list without persisting config or credentials", async (t) => {
  temporaryHome(t);
  const config = ConfigSchema.parse({});
  const mocked = mockProviderCore(config, []);
  const input = { name: "Empty Gateway", baseURL: "https://empty.example/v1", apiKey: "empty-token" };
  await assert.rejects(
    discoverCustomProviderModels(input, async () => Response.json({ data: [] })),
    /returned no models/i,
  );
  assert.deepEqual(readGlobalConfigFile().provider ?? {}, {});
  assert.equal(mocked.secret(), undefined);
  assert.equal(existsSync(appPaths().authPath), false);
});

test("custom provider discovery reports endpoint authorization and HTTP errors", async (t) => {
  temporaryHome(t);
  const input = { name: "Broken Gateway", baseURL: "https://broken.example/v1", apiKey: "bad-token" };
  await assert.rejects(
    discoverCustomProviderModels(input, async (_url, init) => {
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer bad-token");
      return new Response("unauthorized", { status: 401 });
    }),
    /401|unauthorized/i,
  );
});
