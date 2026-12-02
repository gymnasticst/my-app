import type { ProviderConfig } from "../config/schema.js";
import { readGlobalConfigFile, writeGlobalConfig } from "../config/loader.js";
import { saveCredential } from "../auth/store.js";
import { BUILTIN_PROVIDERS, ProviderRegistry } from "./registry.js";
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

/** Register an OpenAI-compatible endpoint without ever writing its API key to ca.json. */
export function registerCustomProvider(
  registry: ProviderRegistry,
  input: CustomProviderInput,
): CustomProviderResult {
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
  };
  writeGlobalConfig({ ...global, provider: { ...globalProviders, [id]: provider } });

  // Credentials stay in the permission-restricted auth store, never in the config file.
  saveCredential(id, apiKey);
  registry.config.provider = { ...(registry.config.provider ?? {}), [id]: provider };
  registry.refresh(id);
  return { id, name, baseURL };
}
