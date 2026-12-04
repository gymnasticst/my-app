import assert from "node:assert/strict";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { toProviderCoreConfig } from "../src/core/providers/provider-core-config.js";

test("provider config projects a built-in model and preserves a selected variant", () => {
  const config = ConfigSchema.parse({ model: "openai/gpt-4o" });
  const projected = toProviderCoreConfig(config, "openai/gpt-4o#high");

  assert.deepEqual(projected.model, {
    providerID: "openai",
    model: "gpt-4o",
    variant: "high",
  });
  assert.equal(projected.providers?.openai?.package, "@opencode/ai/providers/openai");
  assert.deepEqual(projected.providers?.openai?.env, ["OPENAI_API_KEY"]);
  assert.deepEqual(projected.providers?.openai?.models?.["gpt-4o"]?.limit, {
    context: 128_000,
    output: 8_192,
  });
});

test("provider config projects custom OpenAI-compatible endpoint and model overrides without secrets", () => {
  const config = ConfigSchema.parse({
    provider: {
      gateway: {
        name: "Private Gateway",
        api: "openai",
        env: ["GATEWAY_TOKEN"],
        options: {
          baseURL: "https://gateway.example/v1",
          apiKey: "must-not-be-copied",
          headers: { "X-Workspace": "alpha" },
          timeout: 45_000,
        },
        models: {
          "reasoning/model-v2": {
            name: "Reasoning v2",
            toolCall: false,
            attachment: false,
            limit: { context: 64_000, output: 4_000 },
            options: { reasoningEffort: "high", topP: 0.7 },
          },
        },
      },
    },
  });
  const projected = toProviderCoreConfig(config, "gateway/reasoning/model-v2");

  assert.equal(projected.providers?.gateway?.package, "@opencode/ai/providers/openai-compatible");
  assert.deepEqual(projected.providers?.gateway?.env, ["GATEWAY_TOKEN"]);
  assert.deepEqual(projected.providers?.gateway?.settings, {
    baseURL: "https://gateway.example/v1",
    timeout: 45_000,
  });
  assert.deepEqual(projected.providers?.gateway?.headers, { "X-Workspace": "alpha" });
  assert.deepEqual(projected.providers?.gateway?.models?.["reasoning/model-v2"], {
    name: "Reasoning v2",
    settings: { reasoningEffort: "high", topP: 0.7 },
    limit: { context: 64_000, output: 4_000 },
    capabilities: { tools: false, input: ["text"], output: ["text"] },
  });
  assert.equal(JSON.stringify(projected).includes("must-not-be-copied"), false);
});

test("provider config maps Anthropic to the native Anthropic route", () => {
  const config = ConfigSchema.parse({
    provider: {
      team: {
        api: "anthropic",
        options: { baseURL: "https://anthropic.example" },
      },
    },
  });
  const projected = toProviderCoreConfig(config, "team/claude-sonnet");

  assert.equal(projected.providers?.team?.package, "@opencode/ai/providers/anthropic");
  assert.equal(projected.providers?.team?.settings?.baseURL, "https://anthropic.example");
  assert.deepEqual(projected.providers?.team?.env, []);
});

test("provider config rejects model references without a known provider prefix", () => {
  assert.throws(
    () => toProviderCoreConfig(ConfigSchema.parse({}), "unknown/model"),
    /expected provider\/model/,
  );
});

test("provider config preserves OpenCode model identity and capability metadata", () => {
  const config = ConfigSchema.parse({
    provider: {
      gateway: {
        api: "openai",
        options: { baseURL: "https://gateway.example/v1" },
        models: {
          "reasoning/model-v3": {
            name: "Reasoning v3",
            modelID: "reasoning/model-v3-native",
            type: "chat",
            family: "reasoning-family",
            releaseDate: "2026-11",
            reasoning: true,
          },
        },
      },
    },
  });
  const projected = toProviderCoreConfig(config, "gateway/reasoning/model-v3");

  assert.deepEqual(projected.providers?.gateway?.models?.["reasoning/model-v3"], {
    name: "Reasoning v3",
    modelID: "reasoning/model-v3-native",
    type: "chat",
    family: "reasoning-family",
    releaseDate: "2026-11",
    settings: undefined,
    limit: undefined,
    capabilities: {
      tools: true,
      input: ["text", "image"],
      output: ["text"],
      reasoning: { supported: true },
    },
  });
});
