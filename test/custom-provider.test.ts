import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { readGlobalConfigFile } from "../src/core/config/loader.js";
import { getStoredCredential } from "../src/core/auth/store.js";
import { ProviderRegistry } from "../src/core/providers/registry.js";
import { discoverCustomProviderModels, registerCustomProvider } from "../src/core/providers/custom.js";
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
  const input = {
    name: "My Gateway",
    baseURL: "https://gateway.example/v1/",
    apiKey: " private-token ",
  };
  const models = await discoverCustomProviderModels(input, async (url, init) => {
    calls.push(String(url));
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer private-token");
    return Response.json({ data: [{ id: "model-z" }, { id: "model-a" }] });
  });
  // Registration consumes the verified catalog and immediately exposes the
  // models to the picker without making another network request.
  const registered = registerCustomProvider(registry, input, models);
  assert.deepEqual(registered, { id: "my-gateway", name: "My Gateway", baseURL: "https://gateway.example/v1" });
  assert.equal(registry.info().find((item) => item.id === "my-gateway")?.configured, true);
  assert.deepEqual(registry.configuredModels().filter((item) => item.provider === "my-gateway").map((item) => item.id), ["model-a", "model-z"]);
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
  }, models), /already exists/);
  assert.equal(getStoredCredential("my-gateway"), "private-token");
});

test("custom provider rejects invalid endpoints and reserved IDs", (t) => {
  temporaryHome(t);
  const registry = new ProviderRegistry(ConfigSchema.parse({}));
  assert.throws(() => registerCustomProvider(registry, { name: "Custom", baseURL: "file:///etc/passwd", apiKey: "secret" }, ["model"]), /HTTP\(S\)/);
  assert.throws(() => registerCustomProvider(registry, { name: "OpenAI", baseURL: "https://example.com/v1", apiKey: "secret" }, ["model"]), /reserved/);
  const localized = registerCustomProvider(registry, { name: "Провайдер", baseURL: "https://api.example.com/v1", apiKey: "secret" }, ["model"]);
  assert.equal(localized.id, "api");
});


test("custom provider discovery rejects an empty model list without persisting config or credentials", async (t) => {
  temporaryHome(t);
  const registry = new ProviderRegistry(ConfigSchema.parse({}));
  const input = { name: "Empty Gateway", baseURL: "https://empty.example/v1", apiKey: "empty-token" };
  await assert.rejects(
    discoverCustomProviderModels(input, async () => Response.json({ data: [] })),
    /returned no models/i,
  );
  assert.throws(
    () => registerCustomProvider(registry, input, []),
    /without a successfully discovered model catalog/i,
  );
  assert.deepEqual(readGlobalConfigFile().provider ?? {}, {});
  assert.equal(getStoredCredential("empty-gateway"), undefined);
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
