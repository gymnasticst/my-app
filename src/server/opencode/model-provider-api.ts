import type { Config } from "../../core/config/schema.js";
import type { ProviderRegistry } from "../../core/providers/registry.js";

export interface OpenCodeModelProviderApiOptions {
  method: string;
  url: URL;
  directory: string;
  config: Config;
  providers: ProviderRegistry;
}

function providerPackage(api: "openai" | "anthropic"): string {
  return api === "anthropic" ? "@opencode/ai/providers/anthropic" : "@opencode/ai/providers/openai-compatible";
}

function providerInfo(info: ReturnType<ProviderRegistry["info"]>[number]) {
  return {
    id: info.id,
    canonical: info.id,
    name: info.name,
    activation: info.configured || info.local ? "enabled" : "auto",
    package: providerPackage(info.api),
    settings: { baseURL: info.baseURL },
  };
}

function modelInfo(model: ReturnType<ProviderRegistry["configuredModels"]>[number], api: "openai" | "anthropic") {
  return {
    id: model.id,
    modelID: model.id,
    providerID: model.provider,
    name: model.name,
    type: "chat",
    package: providerPackage(api),
    capabilities: {
      tools: model.toolCall,
      input: model.attachment ? ["text", "image"] : ["text"],
      output: ["text"],
      temperature: model.temperature !== undefined,
    },
    variants: [],
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    limit: { context: model.contextLimit, input: model.contextLimit, output: model.outputLimit },
  };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/** OpenCode model and provider catalog routes backed by CodeAgent's provider discovery. */
export function handleOpenCodeModelProviderApi(options: OpenCodeModelProviderApiOptions): Response | undefined {
  if (options.method !== "GET") return undefined;
  const path = options.url.pathname.replace(/\/+$/, "") || "/";
  const location = { directory: options.directory };
  const providers = options.providers.info();

  if (path === "/api/provider") {
    return json({ location, data: providers.map(providerInfo) });
  }

  const providerMatch = /^\/api\/provider\/([^/]+)$/.exec(path);
  if (providerMatch) {
    const id = decodeURIComponent(providerMatch[1]!);
    const info = providers.find((provider) => provider.id === id);
    if (!info) return json({ name: "ProviderNotFoundError", message: `Provider ${id} not found` }, 404);
    return json({ location, data: providerInfo(info) });
  }

  const apiByProvider = new Map(providers.map((provider) => [provider.id, provider.api]));
  const models = options.providers.configuredModels().map((model) => modelInfo(model, apiByProvider.get(model.provider) ?? "openai"));
  if (path === "/api/model") return json({ location, data: models });
  if (path === "/api/model/default") {
    const selected = options.config.model
      ? models.find((model) => model.providerID + "/" + model.id === options.config.model)
      : undefined;
    return json({ location, data: selected ?? null });
  }
  return undefined;
}
