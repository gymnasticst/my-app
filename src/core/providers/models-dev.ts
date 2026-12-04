/**
 * models.dev catalog bridge for providers that do not expose a live /models endpoint.
 * The remote catalog is metadata only; secrets and provider-specific authorization
 * remain in IntegrationRuntime. Results are cached in memory and merged additively
 * so explicit user configuration always wins.
 */
import type { Config } from "../config/schema.js";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appPaths, ensureDir } from "../../util/paths.js";

const CATALOG_URL = "https://models.dev/api.json?type=all";
const CACHE_TTL = 60 * 60 * 1000;
const REQUEST_TIMEOUT = 8_000;

type CatalogModel = {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  release_date?: unknown;
  status?: unknown;
  modalities?: { input?: unknown; output?: unknown };
  capabilities?: { tools?: { supported?: unknown }; reasoning?: { supported?: unknown }; temperature?: unknown };
  limit?: { context?: unknown; input?: unknown; output?: unknown };
  api?: Record<string, {
    base_url?: unknown;
    sdk?: { opencodeai?: unknown; aisdk?: unknown };
  }>;
  recommended_api?: unknown;
};
type CatalogProvider = { id?: unknown; name?: unknown; env?: unknown; models?: Record<string, CatalogModel> };
type Catalog = Record<string, CatalogProvider>;

let cached: { expires: number; value: Catalog } | undefined;
let pending: Promise<Catalog> | undefined;
let retryAfter = 0;
const cacheFile = () => join(appPaths().cacheDir, "models-dev-catalog.json");

async function readDiskCache(): Promise<{ expires: number; value: Catalog } | undefined> {
  try {
    const parsed: unknown = JSON.parse(await readFile(cacheFile(), "utf8"));
    if (!record(parsed) || typeof parsed.expires !== "number" || parsed.expires <= Date.now() || !record(parsed.value)) return undefined;
    return { expires: parsed.expires, value: parsed.value as Catalog };
  } catch {
    return undefined;
  }
}

async function writeDiskCache(value: { expires: number; value: Catalog }): Promise<void> {
  try {
    const path = cacheFile();
    ensureDir(appPaths().cacheDir);
    const temporary = path + "." + process.pid + ".tmp";
    await writeFile(temporary, JSON.stringify(value), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, path);
  } catch {
    // A cache write failure must not prevent use of a successfully fetched catalog.
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
function textList(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : fallback;
}

/** Parse a models.dev payload into CodeAgent's provider config without accepting executable data. */
export function mergeModelsDevCatalog(config: Config, catalog: Catalog): number {
  config.provider ??= {};
  let added = 0;
  for (const [providerID, provider] of Object.entries(catalog)) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(providerID) || !record(provider.models)) continue;
    const models: NonNullable<Config["provider"]>[string]["models"] = {};
    let api: "openai" | "anthropic" | undefined;
    let baseURL: string | undefined;
    for (const [modelID, model] of Object.entries(provider.models)) {
      if (!model || model.type !== undefined && model.type !== "chat" || model.status === "deprecated") continue;
      if (!/^[^\s/]+$/.test(modelID)) continue;
      const routes = Object.entries(model.api ?? {});
      const route = routes.find(([protocol, value]) =>
        (protocol === model.recommended_api || !model.recommended_api) &&
        typeof value?.sdk?.opencodeai === "string");
      const selected = route ?? routes.find(([, value]) => typeof value?.sdk?.opencodeai === "string");
      if (!selected) continue;
      const [protocol, apiInfo] = selected;
      const routePackage = String(apiInfo.sdk?.opencodeai);
      const routeApi = protocol === "messages" || routePackage.includes("/providers/anthropic") ? "anthropic" : "openai";
      api ??= routeApi;
      if (!baseURL && typeof apiInfo.base_url === "string") baseURL = apiInfo.base_url;
      const modalities = model.modalities ?? {};
      const input = textList(modalities.input, ["text"]);
      const output = textList(modalities.output, ["text"]);
      const capabilities = model.capabilities ?? {};
      models[modelID] = {
        name: typeof model.name === "string" ? model.name : modelID,
        package: routePackage,
        options: typeof apiInfo.base_url === "string" ? { baseURL: apiInfo.base_url } : undefined,
        attachment: input.some((item) => item.startsWith("image")),
        reasoning: capabilities.reasoning?.supported === true,
        toolCall: capabilities.tools?.supported !== false,
        limit: {
          context: finite(model.limit?.context, 128_000),
          output: finite(model.limit?.output, 8_192),
        },
      };
    }
    if (!api || Object.keys(models).length === 0) continue;
    const existing = config.provider[providerID];
    if (!existing) {
      config.provider[providerID] = {
        name: typeof provider.name === "string" ? provider.name : providerID,
        api,
        package: models[Object.keys(models)[0]!]!.package,
        options: baseURL ? { baseURL } : undefined,
        env: textList(provider.env, []),
        models,
      };
      added += Object.keys(models).length;
      continue;
    }
    existing.models ??= {};
    for (const [modelID, model] of Object.entries(models)) {
      if (existing.models[modelID]) continue;
      existing.models[modelID] = model;
      added++;
    }
  }
  return added;
}

/** Fetch once per process; on network failure leave existing/bundled providers usable. */
export async function loadModelsDevCatalog(
  config: Config,
  fetcher: typeof fetch = fetch,
): Promise<number> {
  if (cached && cached.expires > Date.now()) return mergeModelsDevCatalog(config, cached.value);
  if (!cached) cached = await readDiskCache();
  if (cached && cached.expires > Date.now()) return mergeModelsDevCatalog(config, cached.value);
  if (retryAfter > Date.now()) return 0;
  if (!pending) {
    pending = fetcher(CATALOG_URL, {
      headers: { accept: "application/json", "user-agent": "CodeAgent/0.26" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    }).then(async (response) => {
      if (!response.ok) throw new Error(`models.dev returned HTTP ${response.status}`);
      const value: unknown = await response.json();
      if (!record(value)) throw new Error("models.dev returned an invalid catalog");
      const catalog = value as Catalog;
      cached = { value: catalog, expires: Date.now() + CACHE_TTL };
      retryAfter = 0;
      await writeDiskCache(cached);
      return catalog;
    }).finally(() => {
      pending = undefined;
    });
  }
  try {
    return mergeModelsDevCatalog(config, await pending);
  } catch {
    retryAfter = Date.now() + 60_000;
    return 0;
  }
}
