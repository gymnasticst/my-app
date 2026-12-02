import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config, ProviderConfig } from "../config/schema.js";
import { appPaths, ensureDir } from "../../util/paths.js";
import { writeFileAtomic } from "../../util/atomic.js";
import { CodeAgentError } from "../../util/errors.js";
import { resolveApiKey, credentialSource, hasCredential } from "../auth/store.js";
import { OpenAIProvider } from "./openai.js";
import { AnthropicProvider } from "./anthropic.js";
import { ProviderError, type Provider, type ProviderInfo, type ProviderModel } from "./types.js";
import { createLogger } from "../../util/log.js";
import { BRAND } from "../../brand.js";

const log = createLogger("providers");

export interface BuiltinProvider {
  name: string;
  api: "openai" | "anthropic";
  baseURL: string;
  env: string[];
  headers?: Record<string, string>;
  local?: boolean;
}

export const BUILTIN_PROVIDERS: Record<string, BuiltinProvider> = {
  openai: {
    name: "OpenAI",
    api: "openai",
    baseURL: "https://api.openai.com/v1",
    env: ["OPENAI_API_KEY"],
  },
  anthropic: {
    name: "Anthropic",
    api: "anthropic",
    baseURL: "https://api.anthropic.com/v1",
    env: ["ANTHROPIC_API_KEY"],
  },
  openrouter: {
    name: "OpenRouter",
    api: "openai",
    baseURL: "https://openrouter.ai/api/v1",
    env: ["OPENROUTER_API_KEY"],
    headers: { "HTTP-Referer": BRAND.website, "X-Title": BRAND.name },
  },
  groq: {
    name: "Groq",
    api: "openai",
    baseURL: "https://api.groq.com/openai/v1",
    env: ["GROQ_API_KEY"],
  },
  deepseek: {
    name: "DeepSeek",
    api: "openai",
    baseURL: "https://api.deepseek.com/v1",
    env: ["DEEPSEEK_API_KEY"],
  },
  xai: {
    name: "xAI",
    api: "openai",
    baseURL: "https://api.x.ai/v1",
    env: ["XAI_API_KEY"],
  },
  mistral: {
    name: "Mistral",
    api: "openai",
    baseURL: "https://api.mistral.ai/v1",
    env: ["MISTRAL_API_KEY"],
  },
  ollama: {
    name: "Ollama (local)",
    api: "openai",
    baseURL: "http://127.0.0.1:11434/v1",
    env: ["OLLAMA_API_KEY"],
    local: true,
  },
  lmstudio: {
    name: "LM Studio (local)",
    api: "openai",
    baseURL: "http://127.0.0.1:1234/v1",
    env: ["LMSTUDIO_API_KEY"],
    local: true,
  },
};

export const DEFAULT_CONTEXT = 128_000;
export const DEFAULT_OUTPUT = 8_192;

export interface ResolvedModel extends ProviderModel {
  providerInstance: Provider;
}

export interface ProviderRegistryOptions {
  fetchImpl?: typeof fetch;
}

export class ProviderRegistry {
  readonly config: Config;
  private readonly fetchImpl?: typeof fetch;
  private readonly cache = new Map<string, Provider>();

  constructor(config: Config, options: ProviderRegistryOptions = {}) {
    this.config = config;
    this.fetchImpl = options.fetchImpl;
  }

  providerIds(): string[] {
    const ids = new Set<string>([...Object.keys(BUILTIN_PROVIDERS), ...Object.keys(this.config.provider ?? {})]);
    for (const disabled of this.config.disabled_providers ?? []) ids.delete(disabled);
    return [...ids].sort();
  }

  builtinFor(id: string): BuiltinProvider | undefined {
    return BUILTIN_PROVIDERS[id];
  }

  providerConfigFor(id: string): ProviderConfig | undefined {
    return this.config.provider?.[id];
  }

  private isDisabled(id: string): boolean {
    if (this.config.disabled_providers?.includes(id)) return true;
    if (this.config.enabled_providers?.length) return !this.config.enabled_providers.includes(id);
    return false;
  }

  info(): ProviderInfo[] {
    return this.providerIds().map((id) => {
      const builtin = BUILTIN_PROVIDERS[id];
      const custom = this.config.provider?.[id];
      const api = custom?.api ?? builtin?.api ?? "openai";
      const baseURL = custom?.options?.baseURL ?? builtin?.baseURL ?? "";
      const configured = hasCredential(id, custom, builtin?.env);
      const models = new Set([
        ...Object.keys(custom?.models ?? {}),
        ...(this.cachedModels(id)?.models ?? []),
      ]);
      return {
        id,
        name: custom?.name ?? builtin?.name ?? id,
        api,
        baseURL,
        configured,
        credentialSource: credentialSource({ provider: id, providerConfig: custom, builtinEnv: builtin?.env }),
        models: [...models].sort(),
        builtin: Boolean(builtin),
        local: Boolean(builtin?.local),
      };
    });
  }

  /** Drop cached adapter instances after credentials or provider configuration change. */
  refresh(providerId?: string): void {
    if (providerId) this.cache.delete(providerId);
    else this.cache.clear();
  }

  hasAnyCredential(): boolean {
    return this.providerIds().some((id) => {
      const custom = this.config.provider?.[id];
      const builtin = BUILTIN_PROVIDERS[id];
      if (builtin?.local) return true;
      return hasCredential(id, custom, builtin?.env);
    });
  }

  getProvider(id: string): Provider {
    const cached = this.cache.get(id);
    if (cached) return cached;
    if (this.isDisabled(id)) throw new CodeAgentError("CONFIG", `Provider "${id}" is disabled in the configuration.`);
    const builtin = BUILTIN_PROVIDERS[id];
    const custom = this.config.provider?.[id];
    if (!builtin && !custom) {
      throw new CodeAgentError("CONFIG", `Unknown provider "${id}".`, {
        hint: `Add it under provider.${id} in ca.json or use one of: ${Object.keys(BUILTIN_PROVIDERS).join(", ")}.`,
      });
    }
    const api = custom?.api ?? builtin?.api ?? "openai";
    const baseURL = (custom?.options?.baseURL ?? builtin?.baseURL ?? "").replace(/\/+$/, "");
    if (!baseURL) {
      throw new CodeAgentError("CONFIG", `Provider "${id}" has no baseURL.`, {
        hint: `Set provider.${id}.options.baseURL in ca.json.`,
      });
    }
    const apiKey = resolveApiKey({ provider: id, providerConfig: custom, builtinEnv: builtin?.env });
    if (!apiKey && !builtin?.local) {
      throw new CodeAgentError("AUTH", `No API key for provider "${id}".`, {
        hint: `Run \`ca auth login ${id}\` or set ${builtin?.env?.[0] ?? `CODEAGENT_API_KEY_${id.toUpperCase()}`}.`,
      });
    }
    const headers = { ...(builtin?.headers ?? {}), ...(custom?.options?.headers ?? {}) };
    const common = {
      id,
      baseURL,
      apiKey,
      headers,
      timeoutMs: custom?.options?.timeout ?? 600_000,
      maxRetries: custom?.options?.maxRetries ?? 2,
      fetchImpl: this.fetchImpl,
    };
    const provider: Provider = api === "anthropic" ? new AnthropicProvider(common) : new OpenAIProvider(common);
    this.cache.set(id, provider);
    return provider;
  }

  splitModelRef(ref: string): { provider: string; model: string } {
    const trimmed = ref.trim();
    if (!trimmed) throw new CodeAgentError("CONFIG", "Model reference is empty");
    const known = this.providerIds().sort((a, b) => b.length - a.length);
    for (const id of known) {
      if (trimmed.startsWith(`${id}/`)) {
        const rest = trimmed.slice(id.length + 1);
        if (rest) return { provider: id, model: rest };
      }
    }
    const slash = trimmed.indexOf("/");
    if (slash > 0) {
      const provider = trimmed.slice(0, slash);
      if (!BUILTIN_PROVIDERS[provider] && !this.config.provider?.[provider]) {
        throw new CodeAgentError("CONFIG", `Unknown provider "${provider}" in model "${ref}".`, {
          hint: "Use provider/model, e.g. openai/gpt-4o, or define the provider in ca.json.",
        });
      }
      return { provider, model: trimmed.slice(slash + 1) };
    }
    for (const [id, provider] of Object.entries(this.config.provider ?? {})) {
      if (provider.models && Object.prototype.hasOwnProperty.call(provider.models, trimmed)) {
        return { provider: id, model: trimmed };
      }
    }
    for (const [id, provider] of Object.entries(this.config.provider ?? {})) {
      if (Object.keys(provider.models ?? {}).length === 1) {
        const only = Object.keys(provider.models!)[0]!;
        if (only === trimmed) return { provider: id, model: trimmed };
      }
    }
    return { provider: "openai", model: trimmed };
  }

  resolveModel(ref?: string): ResolvedModel {
    const modelRef = ref ?? this.config.model;
    if (!modelRef) {
      throw new CodeAgentError("CONFIG", "No model configured.", {
        hint: "Run `ca auth login openai`, then set `model` in ca.json (e.g. \"openai/gpt-4o\") or pass --model.",
      });
    }
    const { provider, model } = this.splitModelRef(modelRef);
    const meta = this.config.provider?.[provider]?.models?.[model];
    const contextLimit = meta?.limit?.context ?? DEFAULT_CONTEXT;
    const outputLimit = meta?.limit?.output ?? Math.min(DEFAULT_OUTPUT, Math.floor(contextLimit / 2));
    return {
      provider,
      id: model,
      ref: `${provider}/${model}`,
      name: meta?.name ?? model,
      contextLimit,
      outputLimit,
      temperature: meta?.temperature,
      maxTokens: meta?.maxTokens,
      toolCall: meta?.toolCall ?? true,
      reasoning: meta?.reasoning ?? false,
      attachment: meta?.attachment ?? true,
      providerInstance: this.getProvider(provider),
    };
  }

  configuredModels(): ProviderModel[] {
    const models: ProviderModel[] = [];
    for (const providerId of this.providerIds()) {
      const provider = this.config.provider?.[providerId];
      const modelIds = new Set([
        ...Object.keys(provider?.models ?? {}),
        ...(this.cachedModels(providerId)?.models ?? []),
      ]);
      for (const modelId of modelIds) {
        const meta = provider?.models?.[modelId];
        const contextLimit = meta?.limit?.context ?? DEFAULT_CONTEXT;
        models.push({
          provider: providerId,
          id: modelId,
          ref: `${providerId}/${modelId}`,
          name: meta?.name ?? modelId,
          contextLimit,
          outputLimit: meta?.limit?.output ?? Math.min(DEFAULT_OUTPUT, Math.floor(contextLimit / 2)),
          temperature: meta?.temperature,
          maxTokens: meta?.maxTokens,
          toolCall: meta?.toolCall ?? true,
          reasoning: meta?.reasoning ?? false,
          attachment: meta?.attachment ?? true,
        });
      }
    }
    return models.sort((a, b) => a.ref.localeCompare(b.ref));
  }

  private cachePath(providerId: string): string {
    return join(appPaths().cacheDir, "models", `${providerId.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
  }

  cachedModels(providerId: string): { models: string[]; fetchedAt: number } | undefined {
    const path = this.cachePath(providerId);
    if (!existsSync(path)) return undefined;
    try {
      const data = JSON.parse(readFileSync(path, "utf8")) as { models?: string[]; fetchedAt?: number };
      if (!Array.isArray(data.models)) return undefined;
      return { models: data.models, fetchedAt: data.fetchedAt ?? 0 };
    } catch {
      return undefined;
    }
  }

  async listModels(
    providerId: string,
    options: { refresh?: boolean; timeoutMs?: number } = {},
  ): Promise<string[]> {
    // Resolve credentials before consulting disk cache: a logged-out provider
    // must not remain usable merely because its old model list is cached.
    const provider = this.getProvider(providerId);
    const cached = this.cachedModels(providerId);
    const fresh = cached && cached.models.length > 0 && Date.now() - cached.fetchedAt < 24 * 60 * 60 * 1000;
    if (cached && fresh && !options.refresh) return cached.models;

    const timeoutMs = options.timeoutMs ?? 15_000;
    let models: string[];
    try {
      models = await provider.listModels(AbortSignal.timeout(timeoutMs));
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new ProviderError(providerId, `Model listing timed out after ${timeoutMs}ms.`, undefined, { cause: error });
      }
      if (error instanceof ProviderError) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      throw new ProviderError(
        providerId,
        `${providerId}: could not reach ${provider.baseURL} while listing models: ${detail}`,
        undefined,
        { cause: error },
      );
    }

    const normalized = [...new Set(models.map((id) => id.trim()).filter(Boolean))].sort();
    // Avoid caching an empty result so transient or incompatible endpoints can
    // be retried instead of hiding the failure for the full cache lifetime.
    if (normalized.length) {
      try {
        ensureDir(join(appPaths().cacheDir, "models"));
        writeFileAtomic(this.cachePath(providerId), JSON.stringify({ fetchedAt: Date.now(), models: normalized }, null, 2));
      } catch (error) {
        log.warn("cannot cache model list", { provider: providerId, error: String(error) });
      }
    }
    return normalized;
  }
}
