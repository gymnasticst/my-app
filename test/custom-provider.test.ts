import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { readGlobalConfigFile } from "../src/core/config/loader.js";
import { getStoredCredential } from "../src/core/auth/store.js";
import { ProviderRegistry } from "../src/core/providers/registry.js";
import { registerCustomProvider } from "../src/core/providers/custom.js";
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

test("custom provider stores endpoint in config, key in auth store, and discovers models", async (t) => {
  temporaryHome(t);
  const calls: string[] = [];
  const registry = new ProviderRegistry(ConfigSchema.parse({}), {
    fetchImpl: async (input, init) => {
      calls.push(String(input));
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer private-token");
      return Response.json({ data: [{ id: "model-z" }, { id: "model-a" }] });
    },
  });
  const registered = registerCustomProvider(registry, {
    name: "My Gateway",
    baseURL: "https://gateway.example/v1/",
    apiKey: " private-token ",
  });
  assert.deepEqual(registered, { id: "my-gateway", name: "My Gateway", baseURL: "https://gateway.example/v1" });
  assert.equal(registry.info().find((item) => item.id === "my-gateway")?.configured, true);
  assert.deepEqual(await registry.listModels("my-gateway", { refresh: true }), ["model-a", "model-z"]);
  assert.deepEqual(calls, ["https://gateway.example/v1/models"]);
  const config = readGlobalConfigFile();
  const provider = (config.provider as Record<string, { options: { baseURL: string; apiKey?: string } }>)["my-gateway"];
  assert.equal(provider.options.baseURL, "https://gateway.example/v1");
  assert.equal(provider.options.apiKey, undefined);
  assert.equal(JSON.stringify(config).includes("private-token"), false);
  assert.equal(getStoredCredential("my-gateway"), "private-token");
  assert.equal(existsSync(appPaths().authPath), true);
  assert.equal((readFileSync(appPaths().authPath, "utf8").match(/private-token/g) ?? []).length, 1);
  const secondRegistry = new ProviderRegistry(ConfigSchema.parse({}));
  assert.throws(() => registerCustomProvider(secondRegistry, {
    name: "MY GATEWAY", baseURL: "https://other.example/v1", apiKey: "replacement-token",
  }), /already exists/);
  assert.equal(getStoredCredential("my-gateway"), "private-token");
});

test("custom provider rejects invalid endpoints and reserved IDs", (t) => {
  temporaryHome(t);
  const registry = new ProviderRegistry(ConfigSchema.parse({}));
  assert.throws(() => registerCustomProvider(registry, { name: "Custom", baseURL: "file:///etc/passwd", apiKey: "secret" }), /HTTP\(S\)/);
  assert.throws(() => registerCustomProvider(registry, { name: "OpenAI", baseURL: "https://example.com/v1", apiKey: "secret" }), /reserved/);
  const localized = registerCustomProvider(registry, { name: "Провайдер", baseURL: "https://api.example.com/v1", apiKey: "secret" });
  assert.equal(localized.id, "api");
});
