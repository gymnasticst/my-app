/**
 * Adapted from OpenCode packages/core/src/aisdk-native.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports provider package normalization and native protocol mapping.
 * Package loading and legacy settings rewriting are implemented in later slices.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Provider as ProviderSchema } from "../../schema/src/provider.js";

export const AISDK_PREFIX = "aisdk:";
export const isAISDK = (value: string | undefined): value is string => value?.startsWith(AISDK_PREFIX) ?? false;
export const aisdk = (value: string) => isAISDK(value) ? value : `${AISDK_PREFIX}${value}`;

export function packageName(value: string): string;
export function packageName(value: undefined): undefined;
export function packageName(value: string | undefined): string | undefined;
export function packageName(value: string | undefined) {
  if (value === undefined) return undefined;
  const name = isAISDK(value) ? value.slice(AISDK_PREFIX.length) : value;
  if (name.startsWith("@opencode-ai/ai/")) return name.replace("@opencode-ai/", "@opencode/");
  return name;
}

export interface Context {
  readonly providerID: string;
  readonly canonical?: string;
  readonly modelID?: string;
  readonly shape?: "responses" | "completions";
  readonly settings?: ProviderSchema.Settings;
}

const PACKAGES: Readonly<Record<string, string>> = {
  "@ai-sdk/amazon-bedrock": "@opencode/ai/providers/amazon-bedrock",
  "@ai-sdk/alibaba": "@opencode/ai/providers/alibaba/chat",
  "@ai-sdk/anthropic": "@opencode/ai/providers/anthropic",
  "@ai-sdk/azure": "@opencode/ai/providers/azure/responses",
  "@ai-sdk/cerebras": "@opencode/ai/providers/cerebras",
  "@ai-sdk/cohere": "@opencode/ai/providers/cohere",
  "@ai-sdk/deepinfra": "@opencode/ai/providers/deepinfra",
  "@ai-sdk/google": "@opencode/ai/providers/google",
  "@ai-sdk/google-vertex": "@opencode/ai/providers/google-vertex",
  "@ai-sdk/google-vertex/anthropic": "@opencode/ai/providers/google-vertex/messages",
  "@ai-sdk/groq": "@opencode/ai/providers/groq",
  "@ai-sdk/mistral": "@opencode/ai/providers/mistral",
  "@ai-sdk/openai": "@opencode/ai/providers/openai",
  "@ai-sdk/openai-compatible": "@opencode/ai/providers/openai-compatible",
  "@ai-sdk/togetherai": "@opencode/ai/providers/togetherai",
  "@ai-sdk/xai": "@opencode/ai/providers/xai",
  "@ai-sdk/gateway": "@opencode/ai/providers/vercel-ai-gateway",
  "@openrouter/ai-sdk-provider": "@opencode/ai/providers/openrouter",
  "ai-gateway-provider": "@opencode/ai/providers/cloudflare-ai-gateway",
  "venice-ai-sdk-provider": "@opencode/ai/providers/venice",
};

const protocols = (name: string) => ({
  "@ai-sdk/openai-compatible": `@opencode/ai/providers/${name}/chat`,
  "@ai-sdk/anthropic": `@opencode/ai/providers/${name}/messages`,
  "@ai-sdk/openai": `@opencode/ai/providers/${name}/responses`,
});

const HOSTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  alibaba: protocols("alibaba"),
  "alibaba-cn": protocols("alibaba"),
  "alibaba-coding-plan": protocols("alibaba"),
  "alibaba-coding-plan-cn": protocols("alibaba"),
  "alibaba-token-plan": protocols("alibaba"),
  "alibaba-token-plan-cn": protocols("alibaba"),
  baseten: { "@ai-sdk/openai-compatible": "@opencode/ai/providers/baseten" },
  "cloudflare-ai-gateway": {
    "@ai-sdk/anthropic": "@opencode/ai/providers/cloudflare-ai-gateway",
    "@ai-sdk/openai": "@opencode/ai/providers/cloudflare-ai-gateway",
    "@ai-sdk/openai-compatible": "@opencode/ai/providers/cloudflare-ai-gateway",
    "ai-gateway-provider": "@opencode/ai/providers/cloudflare-ai-gateway",
  },
  cohere: { "@ai-sdk/openai-compatible": "@opencode/ai/providers/cohere/chat" },
  "cloudflare-workers-ai": { "@ai-sdk/openai-compatible": "@opencode/ai/providers/cloudflare-workers-ai" },
  deepseek: { "@ai-sdk/openai-compatible": "@opencode/ai/providers/deepseek" },
  digitalocean: { "@ai-sdk/openai-compatible": "@opencode/ai/providers/digitalocean" },
  "fireworks-ai": { "@ai-sdk/openai-compatible": "@opencode/ai/providers/fireworks" },
  "google-vertex": {
    "@ai-sdk/openai-compatible": "@opencode/ai/providers/google-vertex/chat",
    "@ai-sdk/mistral": "@opencode/ai/providers/google-vertex/mistral",
  },
  "kimi-for-coding": protocols("moonshot"),
  meta: protocols("meta"),
  minimax: protocols("minimax"),
  "minimax-cn": protocols("minimax"),
  "minimax-coding-plan": protocols("minimax"),
  "minimax-cn-coding-plan": protocols("minimax"),
  moonshotai: protocols("moonshot"),
  "moonshotai-cn": protocols("moonshot"),
  zai: { "@ai-sdk/openai-compatible": "@opencode/ai/providers/zai/chat" },
  "zai-coding-plan": protocols("zai-coding-plan"),
  zhipuai: { "@ai-sdk/openai-compatible": "@opencode/ai/providers/zai/chat" },
  "zhipuai-coding-plan": protocols("zai-coding-plan"),
};

const azureChat = (context: Context) =>
  context.shape === "completions" || context.settings?.useCompletionUrls === true;

const mantle = (modelID: string | undefined) => {
  if (modelID === undefined) return "@opencode/ai/providers/amazon-bedrock/mantle";
  if (modelID.includes("anthropic.")) return "@opencode/ai/providers/amazon-bedrock/mantle/messages";
  return `@opencode/ai/providers/amazon-bedrock/mantle/${modelID.includes("gpt-oss") ? "chat" : "responses"}`;
};

/** Maps installed AI SDK package names to OpenCode's bundled native provider entrypoints. */
export function native(npm: string, context: Context): string | undefined {
  const host = HOSTS[context.providerID]?.[npm];
  if (host) return host;
  if (npm === "@ai-sdk/amazon-bedrock/mantle") return mantle(context.modelID);
  if (npm === "@ai-sdk/azure" && azureChat(context)) return "@opencode/ai/providers/azure/chat";
  return PACKAGES[npm];
}

export const builtinPackages: ReadonlySet<string> = new Set([
  ...Object.values(PACKAGES),
  ...Object.values(HOSTS).flatMap((host) => Object.values(host)),
  "@opencode/ai/providers/amazon-bedrock/mantle",
  "@opencode/ai/providers/amazon-bedrock/mantle/messages",
  "@opencode/ai/providers/amazon-bedrock/mantle/chat",
  "@opencode/ai/providers/amazon-bedrock/mantle/responses",
]);
