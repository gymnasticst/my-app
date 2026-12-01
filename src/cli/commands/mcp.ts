import { bool, flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { updateGlobalConfig, readGlobalConfigFile, writeGlobalConfig } from "../../core/config/loader.js";
import { loadConfig } from "../../core/config/loader.js";
import { McpServerSchema, ConfigSchema } from "../../core/config/schema.js";
import { McpManager } from "../../core/mcp/manager.js";
import { resolveDirectory } from "../util.js";
import { CodeAgentError } from "../../util/errors.js";

export async function mcpCommand(args: Args): Promise<number> {
  const sub = args.positionals[0] ?? "list";
  const directory = resolveDirectory(flag(args, "directory"));
  const loaded = loadConfig({ directory });

  if (sub === "list" || sub === "ls") {
    const entries = Object.entries(loaded.config.mcp ?? {});
    if (!entries.length) {
      process.stdout.write(`${ui.muted("No MCP servers configured. Add one: ferro mcp add <name> -- <command...>")}\n`);
      return 0;
    }
    const rows = entries.map(([name, server]) => [
      name,
      server.type,
      server.type === "remote" ? server.url ?? "" : (server.command ?? []).join(" "),
      server.enabled ? ui.success("enabled") : ui.muted("disabled"),
    ]);
    process.stdout.write(`${table(["server", "type", "target", "state"], rows)}\n`);
    return 0;
  }

  if (sub === "add") {
    const name = args.positionals[1];
    if (!name) throw new CodeAgentError("USAGE", "Usage: ferro mcp add <name> -- <command...>  |  ferro mcp add <name> --url <url>");
    const url = flag(args, "url");
    const command = args.positionals.slice(2);
    const raw = url
      ? { type: "remote" as const, url, enabled: true }
      : { type: "local" as const, command, enabled: true };
    if (!url && !command.length) {
      throw new CodeAgentError("USAGE", "Local MCP server needs a command after `--`.", {
        hint: "Example: ferro mcp add files -- npx -y @modelcontextprotocol/server-filesystem /tmp",
      });
    }
    const parsed = McpServerSchema.safeParse(raw);
    if (!parsed.success) throw new CodeAgentError("CONFIG", parsed.error.issues.map((issue) => issue.message).join("; "));
    const next = readGlobalConfigFile();
    const mcp = { ...((next.mcp as Record<string, unknown>) ?? {}), [name]: parsed.data };
    next.mcp = mcp;
    validate(next);
    const path = writeGlobalConfig(next);
    process.stderr.write(`${ui.success("✓")} added MCP server ${name} (${path})\n`);
    return 0;
  }

  if (sub === "remove" || sub === "rm") {
    const name = args.positionals[1];
    if (!name) throw new CodeAgentError("USAGE", "Usage: ferro mcp remove <name>");
    const next = readGlobalConfigFile();
    const mcp = (next.mcp as Record<string, unknown> | undefined) ?? {};
    if (!(name in mcp)) throw new CodeAgentError("USAGE", `MCP server not configured: ${name}`);
    delete mcp[name];
    next.mcp = mcp;
    writeGlobalConfig(next);
    process.stderr.write(`${ui.success("✓")} removed MCP server ${name}\n`);
    return 0;
  }

  if (sub === "tools" || sub === "status") {
    if (!Object.keys(loaded.config.mcp ?? {}).length) {
      process.stdout.write(`${ui.muted("No MCP servers configured.")}\n`);
      return 0;
    }
    const manager = await McpManager.start(loaded.config, directory);
    try {
      const statuses = manager.serverStatuses();
      if (bool(args, "json")) {
        process.stdout.write(`${JSON.stringify({ servers: statuses, tools: manager.registeredTools().map((tool) => tool.name) }, null, 2)}\n`);
      } else {
        process.stdout.write(
          `${table(
            ["server", "kind", "tools", "status"],
            statuses.map((status) => [
              status.name,
              status.kind,
              String(status.tools),
              status.error ? ui.error(status.error) : ui.success("connected"),
            ]),
          )}\n`,
        );
        if (manager.registeredTools().length) {
          process.stdout.write(`\n${ui.bold("Tools")}\n${manager.registeredTools().map((tool) => `  ${tool.name}`).join("\n")}\n`);
        }
      }
      return statuses.some((status) => status.error && status.error !== "disabled") ? 1 : 0;
    } finally {
      await manager.close();
    }
  }

  throw new CodeAgentError("USAGE", `Unknown mcp subcommand: ${sub}`, {
    hint: "Use: ferro mcp list | add <name> -- <command...> | add <name> --url <url> | remove <name> | tools",
  });
}

function validate(config: Record<string, unknown>): void {
  const parsed = ConfigSchema.safeParse(config);
  if (!parsed.success) throw new CodeAgentError("CONFIG", parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n"));
}

export function mcpHelp(): string {
  return `Usage: ferro mcp <list|add|remove|tools|status>

  list                          Show configured MCP servers
  add <name> -- <command...>    Add a local stdio server
  add <name> --url <url>        Add a remote HTTP server
  remove <name>                 Remove a server from the global config
  tools                         Connect every server and list their tools (--json)

Servers are configured under "mcp" in ferro.json; tools are exposed to the agent as
<server>_<tool> and obey the "mcp" permission rules.`;
}

export { updateGlobalConfig };
