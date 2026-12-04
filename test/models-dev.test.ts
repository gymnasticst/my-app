import assert from "node:assert/strict";
import test from "node:test";
import type { Config } from "../src/core/config/schema.js";
import { loadModelsDevCatalog, mergeModelsDevCatalog } from "../src/core/providers/models-dev.js";
import { toProviderCoreConfig } from "../src/core/providers/provider-core-config.js";

test("models.dev catalog adds Anthropic and non-/models providers without overriding user configuration", () => {
  const config: Config = {
    provider: {
      custom: {
        name: "My custom endpoint",
        api: "openai",
        options: { baseURL: "https://gateway.example/v1" },
        models: { "my-model": { name: "My Model", toolCall: false } },
      },
    },
  };
  const added = mergeModelsDevCatalog(config, {
    anthropic: {
      id: "anthropic",
      name: "Anthropic",
      env: ["ANTHROPIC_API_KEY"],
      models: {
        "claude-sonnet-latest": {
          id: "claude-sonnet-latest",
          name: "Claude Sonnet",
          type: "chat",
          modalities: { input: ["text", "image"], output: ["text"] },
          capabilities: { tools: { supported: true }, reasoning: { supported: true } },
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
    custom: {
      id: "custom",
      name: "Catalog Custom",
      env: ["CUSTOM_API_KEY"],
      models: {
        "my-model": {
          id: "my-model",
          name: "Catalog version",
          api: { "chat-completions": { base_url: "https://catalog.example/v1", sdk: { opencodeai: "@opencode/ai/providers/openai-compatible" } } },
        },
        "catalog-model": {
          id: "catalog-model",
          name: "Catalog Model",
          type: "chat",
          modalities: { input: ["text"], output: ["text"] },
          capabilities: { tools: { supported: true } },
          limit: { context: 64000, output: 4096 },
          api: { "chat-completions": { base_url: "https://catalog.example/v1", sdk: { opencodeai: "@opencode/ai/providers/openai-compatible" } } },
        },
        "native-messages-model": {
          id: "native-messages-model",
          name: "Native Messages Model",
          type: "chat",
          modalities: { input: ["text"], output: ["text"] },
          capabilities: { tools: { supported: true } },
          limit: { context: 64000, output: 4096 },
          api: { messages: { sdk: { opencodeai: "@opencode/ai/providers/anthropic" } } },
        },
      },
    },
  } as never);

  assert.equal(added, 3);
  assert.equal(config.provider?.anthropic?.api, "anthropic");
  assert.equal(config.provider?.anthropic?.options?.baseURL, "https://api.anthropic.com");
  assert.equal(config.provider?.anthropic?.models?.["claude-sonnet-latest"]?.reasoning, true);
  assert.equal(config.provider?.custom?.options?.baseURL, "https://gateway.example/v1");
  assert.equal(config.provider?.custom?.models?.["my-model"]?.name, "My Model");
  assert.equal(config.provider?.custom?.models?.["catalog-model"]?.name, "Catalog Model");
  assert.equal(config.provider?.custom?.models?.["catalog-model"]?.package, "@opencode/ai/providers/openai-compatible");
  assert.equal(config.provider?.custom?.models?.["native-messages-model"]?.package, "@opencode/ai/providers/anthropic");
  const providerCore = toProviderCoreConfig(config);
  assert.equal(providerCore.providers?.anthropic?.package, "@opencode/ai/providers/anthropic");
  assert.equal(providerCore.providers?.custom?.models?.["catalog-model"]?.package, "@opencode/ai/providers/openai-compatible");
  assert.equal(providerCore.providers?.custom?.models?.["catalog-model"]?.settings?.baseURL, "https://catalog.example/v1");
  assert.equal(providerCore.providers?.custom?.models?.["native-messages-model"]?.package, "@opencode/ai/providers/anthropic");
});

test("models.dev catalog ignores malformed providers and deprecated models", () => {
  const config: Config = {};
  const added = mergeModelsDevCatalog(config, {
    "../unsafe": { models: {} },
    retired: {
      name: "Retired",
      models: {
        "old-model": {
          type: "chat",
          status: "deprecated",
          api: { "chat-completions": { sdk: { opencodeai: "@opencode/ai/providers/openai-compatible" } } },
        },
      },
    },
  } as never);
  assert.equal(added, 0);
  assert.deepEqual(config.provider, {});
});

test("models.dev network failure leaves existing provider configuration intact", async () => {
  const config: Config = { provider: { openai: { api: "openai", models: { "gpt-test": { name: "Local" } } } } };
  const count = await loadModelsDevCatalog(config, async () => new Response("unavailable", { status: 503 }));
  assert.equal(count, 0);
  assert.equal(config.provider?.openai?.models?.["gpt-test"]?.name, "Local");
});
