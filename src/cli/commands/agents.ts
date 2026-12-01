import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bool, flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { loadConfig } from "../../core/config/loader.js";
import { loadAgents, primaryAgents, subagents, agentsDir } from "../../core/agent/agents.js";
import { resolveDirectory } from "../util.js";
import { confirm } from "../prompt.js";
import { CodeAgentError } from "../../util/errors.js";

export async function agentsCommand(args: Args): Promise<number> {
  const sub = args.positionals[0] ?? "list";
  const directory = resolveDirectory(flag(args, "directory"));
  const loaded = loadConfig({ directory });
  const agents = loadAgents(loaded.config, directory);
  const name = args.positionals[1];

  if (sub === "list" || sub === "ls") {
    if (bool(args, "json")) {
      process.stdout.write(
        `${JSON.stringify(
          [...agents.values()].map((agent) => ({
            name: agent.name,
            mode: agent.mode,
            model: agent.model ?? null,
            description: agent.description,
            builtin: agent.builtin,
          })),
          null,
          2,
        )}\n`,
      );
      return 0;
    }
    const rows = [...agents.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((agent) => [
        agent.name,
        agent.mode,
        agent.model ?? "default",
        agent.builtin ? "builtin" : "custom",
        agent.description,
      ]);
    process.stdout.write(`${table(["agent", "mode", "model", "kind", "description"], rows)}\n`);
    process.stdout.write(`\n${ui.muted(`Primary: ${primaryAgents(agents).map((agent) => agent.name).join(", ")}`)}\n`);
    process.stdout.write(`${ui.muted(`Subagents: ${subagents(agents).map((agent) => agent.name).join(", ")}`)}\n`);
    return 0;
  }

  if (sub === "show") {
    if (!name) throw new CodeAgentError("USAGE", "Usage: ferro agents show <name>");
    const agent = agents.get(name);
    if (!agent) throw new CodeAgentError("USAGE", `Unknown agent: ${name}`);
    process.stdout.write(
      `${ui.bold(agent.name)} · ${agent.mode} · ${agent.model ?? "default model"}\n${agent.description}\n\n${agent.prompt}\n`,
    );
    if (agent.tools && Object.keys(agent.tools).length) {
      process.stdout.write(`\n${ui.bold("Tools")}\n${JSON.stringify(agent.tools, null, 2)}\n`);
    }
    if (agent.permission) {
      process.stdout.write(`\n${ui.bold("Permissions")}\n${JSON.stringify(agent.permission, null, 2)}\n`);
    }
    return 0;
  }

  if (sub === "create") {
    if (!name) throw new CodeAgentError("USAGE", "Usage: ferro agents create <name> [--description TEXT] [--model provider/model] [--mode primary|subagent] [--prompt TEXT]");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) {
      throw new CodeAgentError("USAGE", "Agent name may only contain letters, digits, dashes and underscores.");
    }
    const target = join(agentsDir(), `${name}.md`);
    if (existsSync(target) && !bool(args, "force")) {
      throw new CodeAgentError("USAGE", `Agent file already exists: ${target}`, { hint: "Pass --force to overwrite." });
    }
    const description = flag(args, "description") ?? `Custom agent ${name}`;
    const mode = flag(args, "mode") ?? "primary";
    if (mode !== "primary" && mode !== "subagent" && mode !== "all") {
      throw new CodeAgentError("USAGE", "--mode must be primary, subagent or all");
    }
    const model = flag(args, "model");
    const prompt = flag(args, "prompt") ?? `You are the ${name} agent. ${description}`;
    const frontmatter = ["---", `description: ${JSON.stringify(description)}`, `mode: ${mode}`];
    if (model) frontmatter.push(`model: ${model}`);
    frontmatter.push("---", "", prompt.trim(), "");
    mkdirSync(agentsDir(), { recursive: true, mode: 0o700 });
    writeFileSync(target, frontmatter.join("\n"), { encoding: "utf8", mode: 0o600 });
    process.stderr.write(`${ui.success("✓")} created ${target}\n`);
    return 0;
  }

  if (sub === "remove" || sub === "rm") {
    if (!name) throw new CodeAgentError("USAGE", "Usage: ferro agents remove <name>");
    const target = join(agentsDir(), `${name}.md`);
    if (!existsSync(target)) {
      throw new CodeAgentError("USAGE", `No custom agent file for ${name}. Built-in agents cannot be removed; disable them in ferro.json.`);
    }
    if (!bool(args, "yes")) {
      const confirmed = await confirm(`Delete agent file ${target}?`);
      if (!confirmed) return 1;
    }
    rmSync(target, { force: true });
    process.stderr.write(`${ui.success("✓")} removed ${name}\n`);
    return 0;
  }

  throw new CodeAgentError("USAGE", `Unknown agents subcommand: ${sub}`, {
    hint: "Use: ferro agents list | show <name> | create <name> | remove <name>",
  });
}

export function agentsHelp(): string {
  return `Usage: ferro agents <list|show|create|remove> [name] [options]

  list                 List built-in, config and file agents (--json)
  show <name>          Print the agent prompt, tools and permissions
  create <name>        Create ~/.config/ferro/agents/<name>.md
                       (--description, --model, --mode primary|subagent|all, --prompt)
  remove <name>        Delete a custom agent file

Project agents live in .ferro/agents/*.md. Built-in agents: build, plan, general.`;
}

export { readFileSync };
