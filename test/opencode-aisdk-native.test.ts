import assert from "node:assert/strict";
import test from "node:test";
import * as AISDKNative from "../packages/core/src/aisdk-native.js";

test("AI SDK package names normalize to OpenCode native package identifiers", () => {
  assert.equal(AISDKNative.AISDK_PREFIX, "aisdk:");
  assert.equal(AISDKNative.isAISDK("aisdk:@ai-sdk/openai"), true);
  assert.equal(AISDKNative.isAISDK("@ai-sdk/openai"), false);
  assert.equal(AISDKNative.aisdk("@ai-sdk/openai"), "aisdk:@ai-sdk/openai");
  assert.equal(AISDKNative.packageName("aisdk:@ai-sdk/openai"), "@ai-sdk/openai");
  assert.equal(
    AISDKNative.packageName("@opencode-ai/ai/providers/openai"),
    "@opencode/ai/providers/openai",
  );
  assert.equal(AISDKNative.packageName(undefined), undefined);
});

test("native package mapping selects built-in OpenCode providers", () => {
  assert.equal(
    AISDKNative.native("@ai-sdk/openai", { providerID: "openai" }),
    "@opencode/ai/providers/openai",
  );
  assert.equal(
    AISDKNative.native("@openrouter/ai-sdk-provider", { providerID: "openrouter" }),
    "@opencode/ai/providers/openrouter",
  );
  assert.equal(
    AISDKNative.native("@ai-sdk/openai-compatible", { providerID: "deepseek" }),
    "@opencode/ai/providers/deepseek",
  );
  assert.equal(
    AISDKNative.native("@ai-sdk/google-vertex/anthropic", { providerID: "google-vertex" }),
    "@opencode/ai/providers/google-vertex/messages",
  );
  assert.equal(AISDKNative.native("@ai-sdk/unknown", { providerID: "unknown" }), undefined);
});

test("native package mapping preserves protocol-specific Azure and Bedrock routes", () => {
  assert.equal(
    AISDKNative.native("@ai-sdk/azure", {
      providerID: "azure",
      shape: "completions",
    }),
    "@opencode/ai/providers/azure/chat",
  );
  assert.equal(
    AISDKNative.native("@ai-sdk/amazon-bedrock/mantle", {
      providerID: "amazon-bedrock",
      modelID: "anthropic.claude-sonnet",
    }),
    "@opencode/ai/providers/amazon-bedrock/mantle/messages",
  );
  assert.equal(
    AISDKNative.native("@ai-sdk/amazon-bedrock/mantle", {
      providerID: "amazon-bedrock",
      modelID: "openai.gpt-oss",
    }),
    "@opencode/ai/providers/amazon-bedrock/mantle/chat",
  );
});
