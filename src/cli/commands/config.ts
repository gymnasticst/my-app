import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { bool, flag, type Args } from "../args.js";
import { ui } from "../format.js";
import { appPaths } from "../../util/paths.js";
import {
  configPathForWrite,
  getByPath,
  loadConfig,
  readGlobalConfigFile,
  setByPath,
  updateGlobalConfig,
  writeGlobalConfig,
  writeSettings,
} from "../../core/config/loader.js";
import { ConfigSchema, formatConfigIssues } from "../../core/config/schema.js";
import { CodeAgentError } from "../../util/errors.js";
import { writeFileAtomic } from "../../util/atomic.js";

function cloneAsPlainData(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => cloneAsPlainData(item));
  }
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out = Object.create(null) as Record<string, unknown>;
    for (const [k, v] of Object.entries(source)) {
      out[k] = cloneAsPlainData(v);
    }
    return out;
  }
  return value;
}

export async function configCommand(args: Args): Promise<number> {
  const sub = args.positionals[0] ?? "list";
  const key = args.positionals[1];
  const rawValue = args.positionals[2];
  const paths = appPaths();

  if (sub === "path" || sub === "paths") {
    const loaded = loadConfig({ directory: flag(args, "directory") });
    const lines = [
      `global config: ${configPathForWrite()}`,
      `auth:          ${paths.authPath}`,
      `database:      ${paths.dbPath}`,
      `data:          ${paths.dataDir}`,
      `logs:          ${paths.logDir}`,
      `snapshots:     ${paths.snapshotDir}`,
      ...loaded.sources.filter((source) => source !== configPathForWrite()).map((source) => `loaded:        ${source}`),
    ];
    process.stdout.write(`${lines.join("\n")}\n`);
    return 0;
  }

  if (sub === "list" || sub === "show" || sub === "get") {
    const loaded = loadConfig({ directory: flag(args, "directory") });
    const value = key ? getByPath(loaded.config, key) : loaded.config;
    if (value === undefined) {
      throw new CodeAgentError("USAGE", `Config key not found: ${key}`);
    }
    process.stdout.write(`${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`);
    return 0;
  }

  if (sub === "set") {
    if (!key || rawValue === undefined) {
      throw new CodeAgentError("USAGE", "Usage: ca config set <key> <value>", {
        hint: "Example: ca config set model openai/gpt-4o",
      });
    }
    let value: unknown = rawValue;
    try {
      value = JSON.parse(rawValue);
    } catch {
      value = rawValue;
    }
    const current = readGlobalConfigFile();
    const next = cloneAsPlainData(current) as Record<string, unknown>;
    setByPath(next, key, value);
    validate(next);
    const path = writeGlobalConfig(next);
    process.stderr.write(`${ui.success("✓")} ${key} = ${JSON.stringify(value)} (${path})\n`);
    return 0;
  }

  if (sub === "unset" || sub === "delete") {
    if (!key) throw new CodeAgentError("USAGE", "Usage: ca config unset <key>");
    const current = readGlobalConfigFile();
    if (!deleteByPath(current, key)) throw new CodeAgentError("USAGE", `Key not set in global config: ${key}`);
    validate(current);
    const path = writeGlobalConfig(current);
    process.stderr.write(`${ui.success("✓")} removed ${key} (${path})\n`);
    return 0;
  }

  if (sub === "edit") {
    if (!process.stdin.isTTY) throw new CodeAgentError("USAGE", "Interactive editor requires a terminal.");
    const path = configPathForWrite();
    if (!existsSync(path)) writeFileAtomic(path, `${JSON.stringify({}, null, 2)}\n`, 0o600);
    const editor = process.env.VISUAL || process.env.EDITOR || "vi";
    const code = await new Promise<number>((resolve) => {
      const child = spawn(editor, [path], { stdio: "inherit", shell: false });
      child.on("close", (exit) => resolve(exit ?? 1));
      child.on("error", () => resolve(1));
    });
    if (code !== 0) throw new CodeAgentError("USAGE", `Editor exited with code ${code}`);
    try {
      loadConfig({ directory: flag(args, "directory") });
      process.stderr.write(`${ui.success("✓")} config is valid\n`);
    } catch (error) {
      throw new CodeAgentError("CONFIG", `Saved config is invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
    return 0;
  }

  if (sub === "theme") {
    const theme = args.positionals[1];
    if (!theme) {
      const loaded = loadConfig({ directory: flag(args, "directory") });
      process.stdout.write(`${loaded.config.tui?.theme ?? loaded.config.theme ?? "codeagent"}\n`);
      return 0;
    }
    writeSettings({ ...readSettingsSafe(), theme });
    process.stderr.write(`${ui.success("✓")} theme = ${theme}\n`);
    return 0;
  }

  if (sub === "refresh" || sub === "reload") {
    const loaded = loadConfig({ directory: flag(args, "directory") });
    process.stdout.write(`${JSON.stringify({ sources: loaded.sources, warnings: loaded.warnings }, null, 2)}\n`);
    return 0;
  }

  throw new CodeAgentError("USAGE", `Unknown config subcommand: ${sub}`, {
    hint: "Use: ca config path | list | get <key> | set <key> <value> | unset <key> | edit",
  });
}

function readSettingsSafe(): Record<string, unknown> {
  try {
    const path = appPaths().statePath;
    void path;
    const settings = appPaths().configDir;
    const file = `${settings}/settings.json`;
    if (!existsSync(file)) return {};
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function validate(config: Record<string, unknown>): void {
  const parsed = ConfigSchema.safeParse(config);
  if (!parsed.success) {
    throw new CodeAgentError("CONFIG", `Invalid configuration:\n${formatConfigIssues(parsed.error)}`);
  }
}

function deleteByPath(target: Record<string, unknown>, path: string): boolean {
  const keys = path.split(".").filter(Boolean);
  if (!keys.length) return false;
  let cursor: Record<string, unknown> = target;
  for (let i = 0; i < keys.length - 1; i++) {
    const next = cursor[keys[i]!];
    if (!next || typeof next !== "object" || Array.isArray(next)) return false;
    cursor = next as Record<string, unknown>;
  }
  const last = keys[keys.length - 1]!;
  if (!(last in cursor)) return false;
  delete cursor[last];
  return true;
}

export function configHelp(): string {
  return `Usage: ca config <path|list|get|set|unset|edit|theme> [key] [value]

  path                Show config, auth, database and log locations
  list                Print the merged configuration
  get <key>           Print one value (dot path, e.g. provider.openai.options.baseURL)
  set <key> <value>   Write to the global config (JSON values are parsed)
  unset <key>         Remove a key from the global config
  edit                Open the global config in $EDITOR and validate it
  theme [name]        Show or set the TUI theme

Project config: ca.json / ca.jsonc in the project root or any parent, plus .ca/ca.json.`;
}

export { updateGlobalConfig };
