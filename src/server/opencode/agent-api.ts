import { loadAgents } from "../../core/agent/agents.js";
import type { Config, PermissionValue } from "../../core/config/schema.js";
import type { ProviderRegistry } from "../../core/providers/registry.js";

export interface OpenCodeAgentApiOptions {
  method: string;
  url: URL;
  directory: string;
  config: Config;
  providers: ProviderRegistry;
}

function permissions(config: Config["permission"]): Array<{ action: string; resource: string; effect: string }> {
  if (!config) return [];
  const result: Array<{ action: string; resource: string; effect: string }> = [];
  for (const [action, value] of Object.entries(config)) {
    if (typeof value === "string") {
      result.push({ action, resource: "*", effect: value });
      continue;
    }
    if (!value || typeof value !== "object") continue;
    for (const [resource, effect] of Object.entries(value)) {
      result.push({ action, resource, effect });
    }
  }
  return result;
}

function agentInfo(agent: ReturnType<typeof loadAgents> extends Map<string, infer T> ? T : never, providers: ProviderRegistry) {
  const result: Record<string, unknown> = {
    id: agent.name,
    name: agent.name,
    request: { settings: {}, headers: {}, body: {} },
    mode: agent.mode,
    hidden: agent.hidden ?? false,
    permissions: permissions(agent.permission),
    steps: agent.maxSteps,
  };
  if (agent.description) result.description = agent.description;
  if (agent.prompt) result.system = agent.prompt;
  if (agent.model) {
    const model = providers.splitModelRef(agent.model);
    result.model = { id: model.model, providerID: model.provider };
  }
  return result;
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/** OpenCode agent catalog routes, using the active project and global agent definitions. */
export function handleOpenCodeAgentApi(options: OpenCodeAgentApiOptions): Response | undefined {
  if (options.method !== "GET") return undefined;
  const path = options.url.pathname.replace(/\/+$/, "") || "/";
  if (!path.startsWith("/api/agent")) return undefined;
  const location = { directory: options.directory };
  const agents = loadAgents(options.config, options.directory);
  const all = [...agents.values()].map((agent) => agentInfo(agent, options.providers));

  if (path === "/api/agent") return json({ location, data: all });
  const match = /^\/api\/agent\/([^/]+)$/.exec(path);
  if (!match) return undefined;
  const id = decodeURIComponent(match[1]!);
  const agent = all.find((item) => item.id === id);
  if (!agent) return json({ name: "AgentNotFoundError", message: `Agent ${id} not found` }, 404);
  return json({ location, data: agent });
}
