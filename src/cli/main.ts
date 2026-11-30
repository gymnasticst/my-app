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
import { FerroError } from "../util/errors.js";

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
  ${ui.accent("ferro")} [directory]                 open the TUI in a project
  ${ui.accent("ferro")} run [prompt...]             run one task non-interactively
  ${ui.accent("ferro")} <command> [options]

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
  ${ui.secondary("config")}       Read and change ferro.json
  ${ui.secondary("mcp")}          Add, remove and inspect MCP servers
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
  ${ui.muted("$")} ferro
  ${ui.muted("$")} ferro ~/code/api
  ${ui.muted("$")} ferro run "add a /healthz endpoint with a test"
  ${ui.muted("$")} ferro run --json "fix the build" > events.jsonl
  ${ui.muted("$")} ferro auth login openai
  ${ui.muted("$")} ferro config set model openai/gpt-4o
  ${ui.muted("$")} ferro sessions list

Config: ferro.json / ferro.jsonc (project and global), AGENTS.md for project rules.
Docs: ${BRAND.website}/docs · License: MIT`;
}

function commandHelp(command: string): string | undefined {
  switch (command) {
    case "run":
      return `Usage: ferro run [prompt...] [-m model] [-a agent] [-s session] [--continue] [--json] [--yes]

Executes one task with the full toolset. Text streams to stdout, tool activity to stderr.
--json emits one JSON object per line (text, tool, session, error, result).
--yes auto-approves permission prompts; without it, prompts are asked on a TTY and denied otherwise.
--sandbox confines Bash tools to the project directory using bubblewrap (Linux) or Seatbelt (macOS).
--sandbox-network explicitly allows network access from sandboxed Bash commands.`;
    case "sessions":
      return `Usage: ferro sessions <list|show|delete|export|recover> [id] [-d dir] [--all] [--limit N] [--json] [--yes]

Sessions are stored in SQLite and survive restarts. "last" selects the newest session
in the current directory. "recover" lists incomplete runs with active file checkpoints;
recover <checkpoint-id> restores pre-run file contents after confirmation.`;
    case "models":
      return `Usage: ferro models [provider] [--refresh] [--json]

Shows providers, their auth state, configured models and the current model. With a
provider argument it lists live model ids from that provider (cached 24h).`;
    case "auth":
      return `Usage: ferro auth <list|login|logout> [provider] [--key KEY]

Keys are stored in auth.json with mode 0600. Environment variables
(OPENAI_API_KEY, ANTHROPIC_API_KEY, FERRO_API_KEY_<PROVIDER>) take precedence.`;
    case "config":
      return `Usage: ferro config <path|list|get|set|unset|edit|theme> [key] [value]

The merged configuration is global config → project ferro.json (root to cwd) →
.ferro/ferro.json → $FERRO_CONFIG. Values are validated before writing.`;
    case "doctor":
      return `Usage: ferro doctor [--json]

Verifies Node, node:sqlite, config, directories, database, provider keys, model,
git, ripgrep, shell and auth file permissions.`;
    case "mcp":
      return `Usage: ferro mcp <list|add|remove|tools>

Local stdio and remote HTTP MCP servers. Tools are exposed as <server>_<tool>.`;
    case "agents":
      return `Usage: ferro agents <list|show|create|remove> [name]

Custom agents live in ~/.config/ferro/agents/*.md (markdown with frontmatter) and
.ferro/agents/*.md. Built-ins: build (full access), plan (read-only), general (subagent).`;
    case "worktree":
      return `Usage: ferro worktree <list|add|remove>`;
    case "init":
      return `Usage: ferro init [--yes] [--model provider/model]`;
    case "undo":
      return `Usage: ferro undo [session] [-d dir]`;
    case "redo":
      return `Usage: ferro redo [session] [-d dir]`;
    case "upgrade":
      return `Usage: ferro upgrade [--dry-run] [--force]`;
    case "uninstall":
      return `Usage: ferro uninstall [--yes] [--purge]`;
    case "paths":
      return `Usage: ferro paths [--json]`;
    case "commands":
      return `Usage: ferro commands <list|show> [name] [--json]

Commands are markdown files in .ferro/commands/ (project) and
~/.config/ferro/commands/ (global), with optional frontmatter: description,
agent, model. Use them with /name in the TUI or --command name in ferro run.
Skills live in .ferro/skills/<name>/SKILL.md and load through the skill tool.`;
    case "stats":
      return `Usage: ferro stats [session] [--all] [--days N] [--json] [-d dir]

Tokens and estimated USD cost per session, model and directory. Prices come
from the built-in table; override with a "pricing" block in ferro.json.`;
    case "serve":
      return `Usage: ferro serve [--host 127.0.0.1] [--port 4096] [--token T] [--yes] [-d dir]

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
      // `ferro <directory>`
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
    throw new FerroError("USAGE", `Unknown command: ${args.command}`, {
      hint: "Run `ferro --help`. To open a project directory: `ferro /path/to/project`.",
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
      throw new FerroError("USAGE", `Unknown command: ${args.command}`);
  }
}

async function startTui(args: Args, positionalDirectory?: string): Promise<number> {
  const directory = resolve(positionalDirectory ?? flag(args, "directory") ?? process.cwd());
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new FerroError("USAGE", `Directory not found: ${directory}`);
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
  if (process.env.FERRO_LOG_FILE || level) {
    setLogTarget({ file: process.env.FERRO_LOG_FILE ?? join(appPaths().logDir, "ferro.log"), level });
    return;
  }
  setLogFile(join(appPaths().logDir, "ferro.log"));
}
