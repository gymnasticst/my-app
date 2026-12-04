import type { Config } from "../../core/config/schema.js";
import type { ProviderCoreRuntime } from "../../core/providers/provider-core-runtime.js";

export interface OpenCodeModelProviderApiOptions {
  method: string;
  url: URL;
  directory: string;
  config: Config;
  providerCore: ProviderCoreRuntime;
}

function providerPackage(api: "openai" | "anthropic"): string {
  return api === "anthropic" ? "@opencode/ai/providers/anthropic" : "@opencode/ai/providers/openai-compatible";
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/** OpenCode model and provider catalog routes backed exclusively by Provider Core. */
export async function handleOpenCodeModelProviderApi(
  options: OpenCodeModelProviderApiOptions,
): Promise<Response | undefined> {
  if (options.method !== "GET") return undefined;
  const path = options.url.pathname.replace(/\/+$/, "") || "/";
  const location = { directory: options.directory };
  const [integrations, models] = await Promise.all([
    options.providerCore.listIntegrations(),
    options.providerCore.listModels(),
  ]);
  const providerInfo = (integration: Awaited<ReturnType<ProviderCoreRuntime["listIntegrations"]>>[number]) => {
    const api = options.config.provider?.[integration.id]?.api ??
      (integration.id === "anthropic" ? "anthropic" : "openai");
    return {
      id: integration.id,
      canonical: integration.id,
      name: integration.name,
      activation: integration.connections.length ? "enabled" : "auto",
      package: providerPackage(api),
      settings: options.config.provider?.[integration.id]?.options?.baseURL
        ? { baseURL: options.config.provider[integration.id]!.options!.baseURL }
        : undefined,
    };
  };
  const providers = integrations.map(providerInfo);

  if (path === "/api/provider") return json({ location, data: providers });

  const providerMatch = /^\/api\/provider\/([^/]+)$/.exec(path);
  if (providerMatch) {
    const id = decodeURIComponent(providerMatch[1]!);
    const info = providers.find((provider) => provider.id === id);
    if (!info) return json({ name: "ProviderNotFoundError", message: `Provider ${id} not found` }, 404);
    return json({ location, data: info });
  }

  const data = models.map((model) => {
    const api = options.config.provider?.[model.providerID]?.api ??
      (model.providerID === "anthropic" ? "anthropic" : "openai");
    return {
      id: model.id,
      modelID: model.id,
      providerID: model.providerID,
      name: model.name,
      type: "chat",
      package: providerPackage(api),
      capabilities: {
        tools: model.tools,
        input: [...model.input],
        output: ["text"],
        temperature: true,
      },
      variants: [],
      time: { released: 0 },
      cost: [],
      status: "active",
      enabled: true,
      limit: { context: model.context, input: model.context, output: model.output },
    };
  });
  if (path === "/api/model") return json({ location, data });
  if (path === "/api/model/default") {
    const selected = options.config.model
      ? data.find((model) => model.providerID + "/" + model.id === options.config.model)
      : undefined;
    return json({ location, data: selected ?? null });
  }
  return undefined;
}
