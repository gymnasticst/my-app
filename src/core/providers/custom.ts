import type { ProviderConfig, Config } from "../config/schema.js";
import type { ProviderCoreRuntime } from "./provider-core-runtime.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../config/loader.js";
import { saveCredential } from "../auth/store.js";
import { BUILTIN_PROVIDERS, ProviderRegistry } from "./registry.js";
import { OpenAIProvider } from "./openai.js";
import { providerBaseURL } from "./provider-core-config.js";
import { CodeAgentError } from "../../util/errors.js";

export interface CustomProviderInput {
  name: string;
  baseURL: string;
  apiKey: string;
}

export interface CustomProviderResult {
  id: string;
  name: string;
  baseURL: string;
}

function normalizeCustomProvider(input: CustomProviderInput) {
  const name = input.name.trim();
  const apiKey = input.apiKey.trim();
  if (!name) throw new CodeAgentError("USAGE", "Provider name cannot be empty.");
  if (name.length > 64) throw new CodeAgentError("USAGE", "Provider name must be 64 characters or fewer.");
  if (!apiKey) throw new CodeAgentError("USAGE", "API key cannot be empty.");

  let endpoint: URL;
  try {
    endpoint = new URL(input.baseURL.trim());
  } catch {
    throw new CodeAgentError("USAGE", "Base URL must be a valid absolute HTTP(S) URL.");
  }
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new CodeAgentError("USAGE", "Base URL must use HTTP(S) and must not contain credentials, query parameters or a fragment.");
  }
  const baseURL = endpoint.toString().replace(/\/+$/, "");
  const nameSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const hostSlug = endpoint.hostname.toLowerCase().split(".")[0]?.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const id = nameSlug || hostSlug || "custom-provider";
  if (BUILTIN_PROVIDERS[id]) {
    throw new CodeAgentError("CONFIG", `Provider ID "${id}" is reserved by a built-in provider.`);
  }
  return { name, apiKey, baseURL, id };
}

/**
 * Verify the OpenAI-compatible endpoint and fetch its live model catalog before
 * writing provider configuration or credentials. An empty catalog is rejected.
 */
export async function discoverCustomProviderModels(
  input: CustomProviderInput,
  fetchImpl?: typeof fetch,
): Promise<string[]> {
  const normalized = normalizeCustomProvider(input);
  const provider = new OpenAIProvider({
    id: normalized.id,
    baseURL: normalized.baseURL,
    apiKey: normalized.apiKey,
    fetchImpl,
  });
  let models: string[];
  try {
    models = await provider.listModels(AbortSignal.timeout(15_000));
  } catch (cause) {
    if (cause instanceof Error) throw cause;
    throw new CodeAgentError("PROVIDER", String(cause));
  }
  const unique = [...new Set(models.map((model) => model.trim()).filter(Boolean))].sort();
  if (!unique.length) {
    throw new CodeAgentError("PROVIDER", `Provider ${normalized.name} returned no models from ${normalized.baseURL}/models.`);
  }
  return unique;
}

/** Discover an OpenAI-compatible provider's live /models catalog and persist it into Provider Core config. */
export async function discoverConfiguredProviderModels(
  config: Config,
  providerID: string,
  apiKey: string,
  fetchImpl?: typeof fetch,
): Promise<string[]> {
  if (providerID === "anthropic") {
    throw new CodeAgentError("PROVIDER", "Anthropic does not expose an OpenAI-compatible /models endpoint; its models.dev catalog integration is required.");
  }
  const baseURL = providerBaseURL(config, providerID);
  if (!baseURL) throw new CodeAgentError("PROVIDER", `No API endpoint is configured for provider ${providerID}.`);
  const client = new OpenAIProvider({ id: providerID, baseURL, apiKey, fetchImpl });
  const models = await client.listModels(AbortSignal.timeout(15_000));
  if (!models.length) throw new CodeAgentError("PROVIDER", `Provider ${providerID} returned an empty model catalog.`);

  const previous = config.provider?.[providerID];
  const provider = {
    ...(previous ?? {}),
    models: {
      ...(previous?.models ?? {}),
      ...Object.fromEntries(models.map((id) => [id, previous?.models?.[id] ?? {}])),
    },
  };
  config.provider = { ...(config.provider ?? {}), [providerID]: provider };
  const global = readGlobalConfigFile();
  const globalProviders = global.provider && typeof global.provider === "object" && !Array.isArray(global.provider)
    ? global.provider as Record<string, unknown>
    : {};
  writeGlobalConfig({ ...global, provider: { ...globalProviders, [providerID]: provider } });
  return models;
}

/** Register only after a successful, non-empty live model discovery. */
export function registerCustomProvider(
  registry: ProviderRegistry,
  input: CustomProviderInput,
  discoveredModels: readonly string[],
): CustomProviderResult {
  const { name, apiKey, baseURL, id } = normalizeCustomProvider(input);
  const models = [...new Set(discoveredModels.map((model) => model.trim()).filter(Boolean))].sort();
  if (!models.length) {
    throw new CodeAgentError("PROVIDER", "Cannot add a custom provider without a successfully discovered model catalog.");
  }

  const global = readGlobalConfigFile();
  const globalProviders = global.provider && typeof global.provider === "object" && !Array.isArray(global.provider)
    ? global.provider as Record<string, unknown>
    : {};
  if (registry.config.provider?.[id] || globalProviders[id]) {
    throw new CodeAgentError("CONFIG", `Provider ID "${id}" already exists. Choose a different provider name or configure the existing provider.`);
  }
  const provider: ProviderConfig = {
    name,
    api: "openai",
    options: { baseURL },
    models: Object.fromEntries(models.map((model) => [model, {}])),
  };
  writeGlobalConfig({ ...global, provider: { ...globalProviders, [id]: provider } });

  // Credentials stay in the permission-restricted auth store, never in config.
  saveCredential(id, apiKey);
  registry.config.provider = { ...(registry.config.provider ?? {}), [id]: provider };
  registry.refresh(id);
  return { id, name, baseURL };
}


/**
 * Register a custom endpoint through Provider Core. The same in-memory config
 * object is updated so the managed Provider Core runtime rebuilds from the
 * persisted provider definition; credentials are stored only in its vault.
 */
export async function registerCustomProviderCore(
  config: Config,
  runtime: ProviderCoreRuntime,
  input: CustomProviderInput,
  discoveredModels: readonly string[],
): Promise<CustomProviderResult> {
  const { name, apiKey, baseURL, id } = normalizeCustomProvider(input);
  const models = [...new Set(discoveredModels.map((model) => model.trim()).filter(Boolean))].sort();
  if (!models.length) {
    throw new CodeAgentError("PROVIDER", "Cannot add a custom provider without a successfully discovered model catalog.");
  }

  const global = readGlobalConfigFile();
  const globalProviders = global.provider && typeof global.provider === "object" && !Array.isArray(global.provider)
    ? global.provider as Record<string, unknown>
    : {};
  if (config.provider?.[id] || globalProviders[id]) {
    throw new CodeAgentError("CONFIG", `Provider ID "${id}" already exists. Choose a different provider name or configure the existing provider.`);
  }

  const provider: ProviderConfig = {
    name,
    api: "openai",
    options: { baseURL },
    models: Object.fromEntries(models.map((model) => [model, {}])),
  };
  const previousProviders = config.provider;
  config.provider = { ...(previousProviders ?? {}), [id]: provider };

  let credentialID: string | undefined;
  let previousCredentialIDs = new Set<string>();
  try {
    // Refresh the managed layer with the candidate endpoint before saving it.
    // Snapshot existing credentials so rollback never removes a pre-existing key.
    const before = await runtime.listIntegrations();
    previousCredentialIDs = new Set(
      before.find((integration) => integration.id === id)?.connections
        .filter((connection) => connection.type === "credential")
        .map((connection) => connection.id) ?? [],
    );
    const storedIntegrations = await runtime.listIntegrations();
    if (!storedIntegrations.some((integration) => integration.id === id)) {
      throw new CodeAgentError("PROVIDER", `Provider Core did not register custom provider ${id}.`);
    }
    credentialID = await runtime.saveKey(id, apiKey);
    await runtime.activateCredential(credentialID);
    const available = await runtime.listModels(id);
    if (!models.every((model) => available.some((entry) => entry.id === model))) {
      throw new CodeAgentError("PROVIDER", `Provider ${name} was not accepted by Provider Core's model catalog.`);
    }

    // Persist only after Provider Core has accepted the provider, credential and catalog.
    writeGlobalConfig({ ...global, provider: { ...globalProviders, [id]: provider } });
    return { id, name, baseURL };
  } catch (cause) {
    config.provider = previousProviders;
    if (credentialID && !previousCredentialIDs.has(credentialID)) {
      await runtime.removeCredential(credentialID).catch(() => undefined);
    }
    await runtime.listIntegrations().catch(() => undefined);
    throw cause;
  }
}
