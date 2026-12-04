import type { Config } from "../config/schema.js";
import type { Input as ProviderCoreConfigInput } from "#codeagent-core/provider-config";
import { Provider as ProviderSchema } from "#codeagent-schema/provider";
import { Model as ModelSchema } from "#codeagent-schema/model";

type Mutable<T> = T extends string | number | boolean | bigint | symbol | null | undefined
  ? T
  : T extends readonly (infer U)[]
    ? Mutable<U>[]
    : T extends object
      ? { -readonly [K in keyof T]: Mutable<T[K]> }
      : T;

const BUILTIN: Readonly<Record<string, {
  readonly api: "openai" | "anthropic";
  readonly baseURL: string;
  readonly env: readonly string[];
  readonly package: string;
}>> = {
  openai: { api: "openai", baseURL: "https://api.openai.com/v1", env: ["OPENAI_API_KEY"], package: "@opencode/ai/providers/openai" },
  anthropic: { api: "anthropic", baseURL: "https://api.anthropic.com", env: ["ANTHROPIC_API_KEY"], package: "@opencode/ai/providers/anthropic" },
  openrouter: { api: "openai", baseURL: "https://openrouter.ai/api/v1", env: ["OPENROUTER_API_KEY"], package: "@opencode/ai/providers/openrouter" },
  groq: { api: "openai", baseURL: "https://api.groq.com/openai/v1", env: ["GROQ_API_KEY"], package: "@opencode/ai/providers/groq" },
  deepseek: { api: "openai", baseURL: "https://api.deepseek.com/v1", env: ["DEEPSEEK_API_KEY"], package: "@opencode/ai/providers/deepseek" },
  xai: { api: "openai", baseURL: "https://api.x.ai/v1", env: ["XAI_API_KEY"], package: "@opencode/ai/providers/xai" },
  mistral: { api: "openai", baseURL: "https://api.mistral.ai/v1", env: ["MISTRAL_API_KEY"], package: "@opencode/ai/providers/mistral" },
  ollama: { api: "openai", baseURL: "http://127.0.0.1:11434/v1", env: ["OLLAMA_API_KEY"], package: "@opencode/ai/providers/openai-compatible" },
  lmstudio: { api: "openai", baseURL: "http://127.0.0.1:1234/v1", env: ["LMSTUDIO_API_KEY"], package: "@opencode/ai/providers/openai-compatible" },
};

/** Resolve the effective endpoint used by Provider Core without exposing credentials. */
export function providerBaseURL(config: Config, providerID: string): string | undefined {
  return config.provider?.[providerID]?.options?.baseURL ?? BUILTIN[providerID]?.baseURL;
}

function splitModelRef(ref: string, providerIDs: readonly string[]) {
  const value = ref.trim();
  const provider = [...providerIDs].sort((a, b) => b.length - a.length)
    .find((id) => value.startsWith(id + "/"));
  if (!provider) throw new Error(`Invalid model reference "${ref}": expected provider/model`);
  const remainder = value.slice(provider.length + 1);
  const hash = remainder.indexOf("#");
  const model = hash < 0 ? remainder : remainder.slice(0, hash);
  const variant = hash < 0 ? undefined : remainder.slice(hash + 1);
  if (!model || (hash >= 0 && !variant)) throw new Error(`Invalid model reference "${ref}"`);
  return { providerID: provider, model, ...(variant ? { variant } : {}) };
}

/**
 * Projects the legacy CLI config into the OpenCode provider config contract.
 * This is a one-way configuration translation, not a provider/runtime fallback.
 * Secrets are deliberately excluded: credentials belong to IntegrationRuntime.
 */
export function toProviderCoreConfig(config: Config, modelRef?: string): ProviderCoreConfigInput {
  const providerIDs = [...new Set([...Object.keys(BUILTIN), ...Object.keys(config.provider ?? {})])];
  const selected = modelRef ? splitModelRef(modelRef, providerIDs) : undefined;
  if (selected && !providerIDs.includes(selected.providerID)) providerIDs.push(selected.providerID);

  const providers: Mutable<NonNullable<ProviderCoreConfigInput["providers"]>> = {};
  for (const id of providerIDs) {
    const legacy = config.provider?.[id];
    const builtin = BUILTIN[id];
    if (!legacy && !builtin && id !== selected?.providerID) continue;
    const api = legacy?.api ?? builtin?.api ?? "openai";
    const baseURL = legacy?.options?.baseURL ?? builtin?.baseURL;
    const packageName = legacy?.package ?? (legacy?.api !== undefined
      ? (api === "anthropic" ? "@opencode/ai/providers/anthropic" : "@opencode/ai/providers/openai-compatible")
      : builtin?.package ?? (
      api === "anthropic"
        ? "@opencode/ai/providers/anthropic"
        : "@opencode/ai/providers/openai-compatible"
    ));
    const models: Mutable<NonNullable<NonNullable<ProviderCoreConfigInput["providers"]>[string]["models"]>> = {};
    for (const [modelID, model] of Object.entries(legacy?.models ?? {})) {
      models[modelID] = {
        name: model.name,
        ...(typeof model.package === "string" ? { package: model.package } : {}),
        ...(typeof model.modelID === "string" ? { modelID: ModelSchema.ID.make(model.modelID) } : {}),
        ...(typeof model.type === "string" ? { type: model.type } : {}),
        ...(typeof model.family === "string" ? { family: ModelSchema.Family.make(model.family) } : {}),
        ...(typeof model.releaseDate === "string" ? { releaseDate: model.releaseDate } : {}),
        settings: model.options as NonNullable<typeof models[string]>["settings"],
        limit: model.limit,
        capabilities: {
          tools: model.toolCall ?? true,
          input: model.attachment === false ? ["text"] : ["text", "image"],
          output: ["text"],
          ...(typeof model.reasoning === "boolean" ? { reasoning: { supported: model.reasoning } } : {}),
        },
      };
    }
    if (selected && id === selected.providerID && !models[selected.model]) {
      models[selected.model] = {
        name: selected.model,
        limit: { context: 128_000, output: 8_192 },
        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      };
    }
    providers[id] = {
      name: legacy?.name ?? id,
      package: packageName,
      env: [...(legacy?.env ?? builtin?.env ?? [])],
      ...(baseURL || legacy?.options?.timeout !== undefined
        ? { settings: {
            ...(baseURL ? { baseURL } : {}),
            ...(legacy?.options?.timeout === undefined ? {} : { timeout: legacy.options.timeout }),
          } }
        : {}),
      ...(legacy?.options?.headers ? { headers: { ...legacy.options.headers } } : {}),
      models,
    };
  }

  return {
    providers,
    ...(selected ? {
      model: {
        providerID: ProviderSchema.ID.make(selected.providerID),
        model: ModelSchema.ID.make(selected.model),
        ...(selected.variant ? { variant: ModelSchema.VariantID.make(selected.variant) } : {}),
      },
    } : {}),
  };
}
