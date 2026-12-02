import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { bool, flag, parseArgs, type Args } from "./args.js";
import { banner, printError, ui } from "./format.js";
import { runCommand } from "./commands/run.js";
import { sessionsCommand, exportCommand, undoCommand, redoCommand } from "./commands/sessions.js";
import { modelsCommand } from "./commands/models.js";
import { authCommand } from "./commands/auth.js";
import { configCommand } from "./commands/config.js";
import { doctorCommand } from "./commands/doctor.js";
import { mcpCommand } from "./commands/mcp.js";
import { pluginsCommand, pluginsHelp } from "./commands/plugins.js";
import { agentsCommand } from "./commands/agents.js";
import { worktreeCommand } from "./commands/worktree.js";
import { pathsCommand, upgradeCommand, uninstallCommand } from "./commands/maintenance.js";
import { initCommand } from "./commands/init.js";
import { commandsCommand } from "./commands/commands.js";
import { statsCommand } from "./commands/stats.js";
import { serveCommand } from "./commands/serve.js";
import { appPaths } from "../util/paths.js";
import { setLogFile, setLogTarget, type LogLevel } from "../util/log.js";
import { BRAND, VERSION, releaseChannel } from "../brand.js";
import { CodeAgentError } from "../util/errors.js";

const COMMANDS = new Set([
  "run",
  "tui",
  "sessions",
  "session",
  "export",
  "models",
  "auth",
  "config",
  "doctor",
  "mcp",
  "plugins",
  "agents",
  "agent",
  "worktree",
  "init",
  "undo",
  "redo",
  "paths",
  "upgrade",
  "uninstall",
  "commands",
  "stats",
  "serve",
  "version",
  "help",
]);

export function helpText(): string {
  return `${banner()}

${ui.bold("Usage")}
  ${ui.accent("ca")} [directory]                 open the TUI in a project
  ${ui.accent("ca")} run [prompt...]             run one task non-interactively
  ${ui.accent("ca")} <command> [options]

${ui.bold("Commands")}
  ${ui.secondary("tui")}          Open the full-screen terminal UI
  ${ui.secondary("run")}          Execute a prompt with tools, streaming to stdout
  ${ui.secondary("sessions")}     List, show, delete, export sessions
  ${ui.secondary("export")}       Export a session as markdown or JSON
  ${ui.secondary("models")}       Providers, models and live model listings
  ${ui.secondary("agents")}       List, inspect and create agents
  ${ui.secondary("commands")}     List file-based slash commands and skills
  ${ui.secondary("stats")}        Token and cost dashboard for sessions
  ${ui.secondary("serve")}        Headless HTTP API for runs and sessions
  ${ui.secondary("auth")}         Store and inspect API keys (0600)
  ${ui.secondary("config")}       Read and change ca.json
  ${ui.secondary("mcp")}          Add, remove and inspect MCP servers
  ${ui.secondary("plugins")}      Review and manage project plugin trust
  ${ui.secondary("worktree")}     Manage git worktrees
  ${ui.secondary("init")}         Generate AGENTS.md from the real project
  ${ui.secondary("undo redo")}    Restore or reapply file checkpoints
  ${ui.secondary("doctor")}       Diagnose the installation
  ${ui.secondary("paths")}        Show config, data and database paths
  ${ui.secondary("upgrade")}      Install the latest version
  ${ui.secondary("uninstall")}    Remove the CLI (optionally purge data)
  ${ui.secondary("version")}      Print version information

${ui.bold("Options")}
  -d, --directory <dir>   Project directory (default: current)
  -m, --model <ref>       Model as provider/model
  -a, --agent <name>      Agent (build, plan, ...)
  -s, --session <id>      Resume a session
      --json              Machine-readable output
  -y, --yes               Auto-approve permission prompts
      --sandbox           Run Bash tools in an OS sandbox (requires bwrap on Linux)
      --sandbox-network   Allow network access inside the OS sandbox
      --print-logs        Write structured logs to stderr
  -h, --help              Show help
  -v, --version           Show version

${ui.bold("Examples")}
  ${ui.muted("$")} ca
  ${ui.muted("$")} ca ~/code/api
  ${ui.muted("$")} ca run "add a /healthz endpoint with a test"
  ${ui.muted("$")} ca run --json "fix the build" > events.jsonl
  ${ui.muted("$")} ca auth login openai
  ${ui.muted("$")} ca config set model openai/gpt-4o
  ${ui.muted("$")} ca sessions list

Config: ca.json / ca.jsonc (project and global), AGENTS.md for project rules.
Docs: ${BRAND.website}/docs · License: MIT`;
}

function commandHelp(command: string): string | undefined {
  switch (command) {
    case "run":
      return `Usage: ca run [prompt...] [-m model] [-a agent] [-s session] [--continue] [--json] [--yes]

Executes one task with the full toolset. Text streams to stdout, tool activity to stderr.
--json emits one JSON object per line (text, tool, session, error, result).
--yes auto-approves permission prompts; without it, prompts are asked on a TTY and denied otherwise.
--sandbox confines Bash tools to the project directory using bubblewrap (Linux) or Seatbelt (macOS).
--sandbox-network explicitly allows network access from sandboxed Bash commands.`;
    case "sessions":
      return `Usage: ca sessions <list|show|delete|export|recover> [id] [-d dir] [--all] [--limit N] [--json] [--yes]

Sessions are stored in SQLite and survive restarts. "last" selects the newest session
in the current directory. "recover" lists incomplete runs with active file checkpoints;
recover <checkpoint-id> restores pre-run file contents after confirmation.`;
    case "models":
      return `Usage: ca models [provider] [--refresh] [--json]

Shows providers, their auth state, configured models and the current model. With a
provider argument it lists live model ids from that provider (cached 24h).`;
    case "auth":
      return `Usage: ca auth <list|login|logout> [provider] [--key KEY]

Keys are stored in auth.json with mode 0600. Environment variables
(OPENAI_API_KEY, ANTHROPIC_API_KEY, CODEAGENT_API_KEY_<PROVIDER>) take precedence.`;
    case "config":
      return `Usage: ca config <path|list|get|set|unset|edit|theme> [key] [value]

The merged configuration is global config → project ca.json (root to cwd) →
.ca/ca.json → $CODEAGENT_CONFIG. Values are validated before writing.`;
    case "doctor":
      return `Usage: ca doctor [--json]

Verifies Node, node:sqlite, config, directories, database, provider keys, model,
git, ripgrep, shell and auth file permissions.`;
    case "mcp":
      return `Usage: ca mcp <list|add|remove|tools>

Local stdio and remote HTTP MCP servers. Tools are exposed as <server>_<tool>.`;
    case "plugins":
      return pluginsHelp();
    case "agents":
      return `Usage: ca agents <list|show|create|remove> [name]

Custom agents live in ~/.config/ca/agents/*.md (markdown with frontmatter) and
.ca/agents/*.md. Built-ins: build (full access), plan (read-only), general (subagent).`;
    case "worktree":
      return `Usage: ca worktree <list|add|remove>`;
    case "init":
      return `Usage: ca init [--yes] [--model provider/model]`;
    case "undo":
      return `Usage: ca undo [session] [-d dir]`;
    case "redo":
      return `Usage: ca redo [session] [-d dir]`;
    case "upgrade":
      return `Usage: ca upgrade [--dry-run] [--force]`;
    case "uninstall":
      return `Usage: ca uninstall [--yes] [--purge]`;
    case "paths":
      return `Usage: ca paths [--json]`;
    case "commands":
      return `Usage: ca commands <list|show> [name] [--json]

Commands are markdown files in .ca/commands/ (project) and
~/.config/ca/commands/ (global), with optional frontmatter: description,
agent, model. Use them with /name in the TUI or --command name in ca run.
Skills live in .ca/skills/<name>/SKILL.md and load through the skill tool.`;
    case "stats":
      return `Usage: ca stats [session] [--all] [--days N] [--json] [-d dir]

Tokens and estimated USD cost per session, model and directory. Prices come
from the built-in table; override with a "pricing" block in ca.json.`;
    case "serve":
      return `Usage: ca serve [--host 127.0.0.1] [--port 4096] [--token T] [--yes] [-d dir]

Headless HTTP API: GET /health, /models, /sessions, /sessions/:id,
/sessions/:id/export; POST /run {"prompt":"...","sessionId":"...","images":[]}.
Streams SSE by default; --yes auto-approves tools, otherwise they are denied.`;
    default:
      return undefined;
  }
}

export async function runCli(argv: string[]): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    printError(error);
    return 2;
  }

  setupLogging(args);

  if (bool(args, "version") || args.command === "version") {
    process.stdout.write(`${BRAND.name} ${VERSION} (${releaseChannel()}) · node ${process.versions.node} · ${process.platform} ${process.arch}\n`);
    return 0;
  }
  if (bool(args, "help")) {
    const target = args.command && args.command !== "help" ? args.command : args.positionals[0];
    process.stdout.write(`${(target && commandHelp(target)) || helpText()}\n`);
    return 0;
  }
  if (!args.command) {
    if (args.positionals.length) {
      // `ca <directory>`
      return startTui(args, args.positionals[0]);
    }
    return startTui(args);
  }

  if (args.command === "help") {
    const target = args.positionals[0];
    process.stdout.write(`${(target && commandHelp(target)) || helpText()}\n`);
    return 0;
  }

  if (!COMMANDS.has(args.command)) {
    const candidate = resolve(args.command);
    if (existsSync(candidate) && statSync(candidate).isDirectory()) {
      return startTui(args, args.command);
    }
    throw new CodeAgentError("USAGE", `Unknown command: ${args.command}`, {
      hint: "Run `ca --help`. To open a project directory: `ca /path/to/project`.",
    });
  }

  switch (args.command) {
    case "run":
      return runCommand(args);
    case "tui":
      return startTui(args, args.positionals[0]);
    case "sessions":
    case "session":
      return sessionsCommand(args);
    case "export":
      return exportCommand(args);
    case "models":
      return modelsCommand(args);
    case "auth":
      return authCommand(args);
    case "config":
      return configCommand(args);
    case "doctor":
      return doctorCommand(args);
    case "mcp":
      return mcpCommand(args);
    case "plugins":
      return pluginsCommand(args);
    case "agents":
    case "agent":
      return agentsCommand(args);
    case "worktree":
      return worktreeCommand(args);
    case "init":
      return initCommand(args);
    case "undo":
      return undoCommand(args);
    case "redo":
      return redoCommand(args);
    case "paths":
      return pathsCommand(args);
    case "upgrade":
      return upgradeCommand(args);
    case "uninstall":
      return uninstallCommand(args);
    case "commands":
      return commandsCommand(args);
    case "stats":
      return statsCommand(args);
    case "serve":
      return serveCommand(args);
    default:
      throw new CodeAgentError("USAGE", `Unknown command: ${args.command}`);
  }
}

async function startTui(args: Args, positionalDirectory?: string): Promise<number> {
  const directory = resolve(positionalDirectory ?? flag(args, "directory") ?? process.cwd());
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new CodeAgentError("USAGE", `Directory not found: ${directory}`);
  }
  const { runTui } = await import("../tui/run.js");
  return runTui({
    directory,
    model: flag(args, "model"),
    agent: flag(args, "agent"),
    sessionId: flag(args, "session"),
    continueSession: bool(args, "continue"),
    theme: flag(args, "theme"),
  });
}

function setupLogging(args: Args): void {
  const level = flag(args, "log-level") as LogLevel | undefined;
  if (bool(args, "print-logs")) {
    setLogTarget({ stderr: true, level });
    return;
  }
  if (process.env.CODEAGENT_LOG_FILE || level) {
    setLogTarget({ file: process.env.CODEAGENT_LOG_FILE ?? join(appPaths().logDir, "ca.log"), level });
    return;
  }
  setLogFile(join(appPaths().logDir, "ca.log"));
}
