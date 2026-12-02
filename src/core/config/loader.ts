import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { z } from "zod";
import { ConfigSchema, formatConfigIssues, type Config } from "./schema.js";
import { appPaths, ensureDir } from "../../util/paths.js";
import { CodeAgentError } from "../../util/errors.js";
import { parseJsonc } from "../../util/jsonc.js";
import { writeFileAtomic } from "../../util/atomic.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("config");

export interface LoadedConfig {
  config: Config;
  sources: string[];
  warnings: string[];
  directory: string;
  globalPath: string;
  projectFiles: string[];
}

const CONFIG_NAMES = ["ca.json", "ca.jsonc"];

function findConfigFile(directory: string): string | undefined {
  for (const name of CONFIG_NAMES) {
    const path = join(directory, name);
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return undefined;
}

function ancestors(directory: string): string[] {
  const chain: string[] = [];
  let current = resolve(directory);
  const root = parse(current).root;
  for (;;) {
    chain.push(current);
    if (current === root) break;
    current = dirname(current);
  }
  return chain.reverse(); // root first, cwd last
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function deepMerge(base: unknown, next: unknown): unknown {
  if (isPlainObject(base) && isPlainObject(next)) {
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(next)) {
      out[key] = key in out ? deepMerge(out[key], value) : value;
    }
    return out;
  }
  return next === undefined ? base : next;
}

function readConfigFile(path: string, warnings: string[]): Record<string, unknown> {
  try {
    const raw = readFileSync(path, "utf8");
    const parsed = parseJsonc<Record<string, unknown>>(raw, path);
    if (!isPlainObject(parsed)) throw new Error("Config root must be a JSON object");
    return parsed;
  } catch (error) {
    throw new CodeAgentError("CONFIG", `Cannot read config at ${path}: ${error instanceof Error ? error.message : String(error)}`, {
      hint: "Fix the JSON syntax or remove the file.",
    });
  }
}

export interface LoadConfigOptions {
  directory?: string;
  file?: string;
  cwd?: string;
  requireModel?: boolean;
}

export function loadConfig(options: LoadConfigOptions = {}): LoadedConfig {
  const paths = appPaths();
  const directory = resolve(options.directory ?? options.cwd ?? process.cwd());
  const warnings: string[] = [];
  const sources: string[] = [];
  let merged: Record<string, unknown> = {};

  const settingsPath = join(paths.configDir, "settings.json");
  if (existsSync(settingsPath)) {
    // Internal settings written by the TUI; lowest precedence.
    const internal = readConfigFile(settingsPath, warnings);
    delete internal.themeMigrated;
    merged = deepMerge(merged, internal) as Record<string, unknown>;
    sources.push(settingsPath);
  }

  const globalFile = findConfigFile(paths.configDir);
  if (globalFile) {
    merged = deepMerge(merged, readConfigFile(globalFile, warnings)) as Record<string, unknown>;
    sources.push(globalFile);
  }

  const projectFiles: string[] = [];
  const chain = ancestors(directory);
  for (const dir of chain) {
    const file = findConfigFile(dir);
    if (file && file !== globalFile) {
      merged = deepMerge(merged, readConfigFile(file, warnings)) as Record<string, unknown>;
      sources.push(file);
      projectFiles.push(file);
    }
  }
  for (const dir of chain) {
    const file = findConfigFile(join(dir, ".ca"));
    if (file) {
      merged = deepMerge(merged, readConfigFile(file, warnings)) as Record<string, unknown>;
      sources.push(file);
      projectFiles.push(file);
    }
  }

  if (options.file) {
    const file = resolve(directory, options.file);
    merged = deepMerge(merged, readConfigFile(file, warnings)) as Record<string, unknown>;
    sources.push(file);
  }
  if (process.env.CODEAGENT_CONFIG) {
    const file = resolve(process.env.CODEAGENT_CONFIG);
    merged = deepMerge(merged, readConfigFile(file, warnings)) as Record<string, unknown>;
    sources.push(file);
  }

  if (process.env.CODEAGENT_MODEL) merged.model = process.env.CODEAGENT_MODEL;
  if (process.env.CODEAGENT_AGENT) merged.default_agent = process.env.CODEAGENT_AGENT;

  const parsed = ConfigSchema.safeParse(merged);
  if (!parsed.success) {
    throw new CodeAgentError("CONFIG", `Invalid CodeAgent configuration:\n${formatConfigIssues(parsed.error)}`, {
      details: parsed.error.issues,
      hint: `Check ${sources.join(", ") || "your config"}.`,
    });
  }

  const config = parsed.data;
  if (config.model === "") {
    throw new CodeAgentError("CONFIG", "`model` must not be empty. Use `provider/model`, for example `openai/gpt-4o`.");
  }
  for (const [name, agent] of Object.entries(config.agent ?? {})) {
    if (agent.mode === "all") continue;
    if (agent.mode && agent.mode !== "primary" && agent.mode !== "subagent") {
      warnings.push(`agent.${name}.mode: expected primary or subagent`);
    }
  }
  for (const [name, server] of Object.entries(config.mcp ?? {})) {
    if (server.type === "local" && (!server.command || server.command.length === 0)) {
      throw new CodeAgentError("CONFIG", `mcp.${name}: local MCP server needs a command array.`);
    }
    if (server.type === "remote" && !server.url) {
      throw new CodeAgentError("CONFIG", `mcp.${name}: remote MCP server needs a url.`);
    }
  }

  return {
    config,
    sources,
    warnings,
    directory,
    globalPath: globalFile ?? join(paths.configDir, "ca.json"),
    projectFiles,
  };
}

export function configPathForWrite(): string {
  const paths = appPaths();
  const existing = findConfigFile(paths.configDir);
  return existing ?? join(paths.configDir, "ca.json");
}

export function readGlobalConfigFile(): Record<string, unknown> {
  const path = configPathForWrite();
  if (!existsSync(path)) return {};
  return readConfigFile(path, []);
}

export function writeGlobalConfig(next: Record<string, unknown>): string {
  const paths = appPaths();
  ensureDir(paths.configDir);
  const path = configPathForWrite();
  writeFileAtomic(path, `${JSON.stringify(next, null, 2)}\n`, 0o600);
  return path;
}

export function updateGlobalConfig(patch: Record<string, unknown>): string {
  const current = readGlobalConfigFile();
  const next = deepMerge(current, patch) as Record<string, unknown>;
  return writeGlobalConfig(next);
}

export function getByPath(value: unknown, path: string): unknown {
  return path
    .split(".")
    .filter(Boolean)
    .reduce<unknown>((acc, key) => (isPlainObject(acc) ? acc[key] : undefined), value);
}

const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function isForbiddenPathKey(key: string): boolean {
  return FORBIDDEN_PATH_KEYS.has(key);
}

export function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split(".").filter(Boolean);
  if (keys.length === 0) throw new CodeAgentError("USAGE", "Config key is empty");
  if (keys.some(isForbiddenPathKey)) {
    throw new CodeAgentError("USAGE", "Config key contains a forbidden path segment");
  }

  let cursor: Record<string, unknown> = target;
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i]!;
    const hasOwn = Object.hasOwn(cursor, key);
    const next = hasOwn ? (cursor as Record<string, unknown>)[key] : undefined;
    if (!isPlainObject(next)) {
      (cursor as Record<string, unknown>)[key] = Object.create(null) as Record<string, unknown>;
    }
    cursor = (cursor as Record<string, unknown>)[key] as Record<string, unknown>;
  }

  const lastKey = keys[keys.length - 1]!;
  (cursor as Record<string, unknown>)[lastKey] = value;
}

export function agentFiles(directory: string): string[] {
  const paths = appPaths();
  const files: string[] = [];
  for (const base of [paths.agentsDir, join(directory, ".ca", "agents"), join(directory, "agents")]) {
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base)) {
      if (entry.endsWith(".md")) files.push(join(base, entry));
    }
  }
  return files;
}

export function settingsFilePath(): string {
  return join(appPaths().configDir, "settings.json");
}

export function readSettings(): Record<string, unknown> {
  const path = settingsFilePath();
  if (!existsSync(path)) return {};
  return readConfigFile(path, []);
}

export function writeSettings(settings: Record<string, unknown>): void {
  ensureDir(appPaths().configDir);
  writeFileAtomic(settingsFilePath(), `${JSON.stringify(settings, null, 2)}\n`, 0o600);
}

export function configSummary(loaded: LoadedConfig): string {
  return [
    `sources: ${loaded.sources.length ? loaded.sources.join(", ") : "none"}`,
    `model: ${loaded.config.model ?? "not set"}`,
    `agent: ${loaded.config.default_agent ?? "build"}`,
    `providers: ${Object.keys(loaded.config.provider ?? {}).join(", ") || "builtin only"}`,
  ].join("\n");
}

export function logConfigSources(loaded: LoadedConfig): void {
  log.debug("config loaded", { sources: loaded.sources, directory: loaded.directory });
}

export function assertConfigModel(config: Config): void {
  if (!config.model) {
    throw new CodeAgentError("CONFIG", "No model configured.", {
      hint: "Run `ca auth login openai`, then `ca config set model openai/gpt-4o`, or pass --model provider/model.",
    });
  }
  void z;
}
