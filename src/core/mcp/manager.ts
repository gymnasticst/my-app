import type { Config, McpServerConfig } from "../config/schema.js";
import { LocalMcpClient, HttpMcpClient, sanitizeToolName, type McpClient, type McpToolInfo } from "./client.js";
import type { Tool, ToolContext, ToolResult } from "../tools/types.js";
import { ToolError } from "../tools/tool-error.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("mcp");

export interface McpServerStatus {
  name: string;
  kind: "local" | "remote";
  tools: number;
  error?: string;
  command?: string[];
  url?: string;
}

export class McpManager {
  private readonly clients = new Map<string, McpClient>();
  private readonly toolCaches = new Map<string, McpToolInfo[]>();
  private readonly errors = new Map<string, string>();
  private readonly tools: Tool[] = [];
  private readonly statuses: McpServerStatus[] = [];

  static async start(config: Config, directory: string): Promise<McpManager> {
    const manager = new McpManager();
    for (const [name, serverConfig] of Object.entries(config.mcp ?? {})) {
      if (!serverConfig.enabled) {
        manager.statuses.push({ name, kind: serverConfig.type, tools: 0, error: "disabled" });
        continue;
      }
      try {
        const client =
          serverConfig.type === "remote"
            ? new HttpMcpClient({
                name,
                url: serverConfig.url!,
                headers: serverConfig.headers,
                timeoutMs: serverConfig.timeout,
              })
            : new LocalMcpClient({
                name,
                command: serverConfig.command!,
                environment: serverConfig.environment,
                cwd: directory,
                timeoutMs: serverConfig.timeout,
              });
        await client.start();
        const tools = await client.listTools();
        manager.clients.set(name, client);
        manager.toolCaches.set(name, tools);
        manager.registerTools(name, tools);
        manager.statuses.push({
          name,
          kind: client.kind,
          tools: tools.length,
          command: serverConfig.command,
          url: serverConfig.url,
        });
        log.info("mcp server ready", { name, tools: tools.length });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        manager.errors.set(name, message);
        manager.statuses.push({
          name,
          kind: serverConfig.type,
          tools: 0,
          error: message,
          command: serverConfig.command,
          url: serverConfig.url,
        });
        log.warn("mcp server failed", { name, error: message });
      }
    }
    return manager;
  }

  private registerTools(server: string, tools: McpToolInfo[]): void {
    for (const info of tools) {
      const toolName = sanitizeToolName(server, info.name);
      const tool: Tool = {
        name: toolName,
        description: `[MCP ${server}] ${info.description}`,
        parameters: info.inputSchema as Record<string, unknown>,
        parse(input: unknown): unknown {
          if (input === undefined || input === null) return {};
          if (typeof input !== "object" || Array.isArray(input)) {
            throw new ToolError(`Invalid arguments for ${toolName}: expected an object`);
          }
          return input;
        },
        execute: async (input: unknown, context: ToolContext): Promise<ToolResult> => {
          const approval = await context.permissions.ensure({
            sessionId: context.sessionId,
            action: "mcp",
            resource: `${server}.${info.name}`,
            title: `MCP ${server}: ${info.name}`,
            details: JSON.stringify(input ?? {}, null, 2).slice(0, 2000),
          });
          if (!approval.allowed) {
            return { title: `${server}.${info.name}`, output: "Permission denied for MCP tool.", isError: true, denied: true };
          }
          const client = this.clients.get(server);
          if (!client) throw new ToolError(`MCP server ${server} is not connected`);
          const result = await client.callTool(info.name, (input ?? {}) as Record<string, unknown>, context.signal);
          return {
            title: `mcp ${server}: ${info.name}`,
            output: result.output,
            isError: result.isError,
            metadata: { server, tool: info.name },
          };
        },
      };
      this.tools.push(tool);
    }
  }

  registeredTools(): Tool[] {
    return [...this.tools];
  }

  serverStatuses(): McpServerStatus[] {
    return [...this.statuses];
  }

  errorsByName(): Record<string, string> {
    return Object.fromEntries(this.errors);
  }

  async close(): Promise<void> {
    for (const client of this.clients.values()) {
      await client.close().catch(() => undefined);
    }
    this.clients.clear();
  }
}

export function mcpConfigSummary(config: Config): string {
  const entries = Object.entries(config.mcp ?? {});
  if (!entries.length) return "No MCP servers configured.";
  return entries
    .map(([name, server]) => `${name}: ${server.type === "remote" ? server.url : (server.command ?? []).join(" ")}${server.enabled ? "" : " (disabled)"}`)
    .join("\n");
}

export type { McpServerConfig };
