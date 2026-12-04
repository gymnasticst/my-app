/**
 * OpenCode-style config discovery for the new schema/runtime.
 * Loads global and project ca.json/ca.jsonc documents in precedence order,
 * validates them against packages/schema/src/config.ts and returns their sources.
 * File watching, remote config and integration documents remain separate slices.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { Effect, Schema } from "effect";
import { Config as ConfigSchema } from "../../schema/src/config.js";
import { parseJsonc } from "../../../src/util/jsonc.js";
import { appPaths } from "../../../src/util/paths.js";

export class ConfigLoadError extends Schema.TaggedError<ConfigLoadError>()(
  "ConfigRuntime.ConfigLoadError",
  { path: Schema.String, detail: Schema.String },
) {
  override get message() {
    return `Cannot load config at ${this.path}: ${this.detail}`;
  }
}

export interface Options {
  readonly directory?: string;
  readonly file?: string;
  readonly global?: boolean;
  readonly project?: boolean;
}

export interface Loaded {
  readonly info: ConfigSchema.Info;
  readonly sources: readonly string[];
  readonly directory: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const merge = (base: unknown, next: unknown): unknown => {
  if (!isRecord(base) || !isRecord(next)) return next === undefined ? base : next;
  const output: Record<string, unknown> = Object.assign(Object.create(null), base);
  for (const [key, value] of Object.entries(next)) {
    if (key === "__proto__" || key === "prototype" || key === "constructor") continue;
    output[key] = Object.hasOwn(output, key) ? merge(output[key], value) : value;
  }
  return output;
};

const names = ["ca.json", "ca.jsonc"] as const;

const findConfig = (directory: string) => {
  for (const name of names) {
    const path = join(directory, name);
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
};

const ancestors = (directory: string) => {
  const result: string[] = [];
  let current = resolve(directory);
  const root = parse(current).root;
  for (;;) {
    result.push(current);
    if (current === root) return result.reverse();
    current = dirname(current);
  }
};

const read = (path: string) => {
  const parsed: unknown = parseJsonc(readFileSync(path, "utf8"), path);
  if (!isRecord(parsed)) throw new Error("Config root must be an object");
  return parsed;
};

const decodeInfo = Schema.decodeUnknownSync(ConfigSchema.Info, {
  errors: "all",
  onExcessProperty: "ignore",
});

const loadSync = (options: Options): Loaded => {
  const directory = resolve(options.directory ?? process.cwd());
  const sources: string[] = [];
  let combined: Record<string, unknown> = Object.create(null);

  if (options.global !== false) {
    const globalFile = findConfig(appPaths().configDir);
    if (globalFile) {
      combined = merge(combined, read(globalFile)) as Record<string, unknown>;
      sources.push(globalFile);
    }
  }

  if (options.project !== false) {
    const chain = ancestors(directory);
    for (const dir of chain) {
      const file = findConfig(dir);
      if (file) {
        combined = merge(combined, read(file)) as Record<string, unknown>;
        sources.push(file);
      }
    }
    for (const dir of chain) {
      const file = findConfig(join(dir, ".ca"));
      if (file) {
        combined = merge(combined, read(file)) as Record<string, unknown>;
        sources.push(file);
      }
    }
  }

  const explicit = options.file
    ? resolve(directory, options.file)
    : process.env.CODEAGENT_CONFIG?.trim()
      ? resolve(process.env.CODEAGENT_CONFIG.trim())
      : undefined;
  if (explicit) {
    combined = merge(combined, read(explicit)) as Record<string, unknown>;
    sources.push(explicit);
  }

  if (process.env.CODEAGENT_MODEL?.trim()) combined.model = process.env.CODEAGENT_MODEL.trim();
  if (process.env.CODEAGENT_AGENT?.trim()) combined.default_agent = process.env.CODEAGENT_AGENT.trim();

  try {
    return { info: decodeInfo(combined), sources, directory };
  } catch (cause) {
    throw new ConfigLoadError({
      path: sources.at(-1) ?? "configuration",
      detail: cause instanceof Error ? cause.message : String(cause),
    });
  }
};

/** Load and validate config documents from lowest to highest precedence. */
export const load = (options: Options = {}) =>
  Effect.try({
    try: () => loadSync(options),
    catch: (cause) => cause instanceof ConfigLoadError
      ? cause
      : new ConfigLoadError({
          path: options.file ?? process.env.CODEAGENT_CONFIG ?? options.directory ?? process.cwd(),
          detail: cause instanceof Error ? cause.message : String(cause),
        }),
  });
