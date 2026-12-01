import { CodeAgentError } from "../util/errors.js";

const ALIASES: Record<string, string> = {
  m: "model",
  a: "agent",
  s: "session",
  d: "directory",
  o: "output",
  p: "prompt",
  t: "theme",
  y: "yes",
  h: "help",
  v: "version",
  c: "continue",
  f: "format",
  k: "key",
  n: "name",
};

const VALUE_FLAGS = new Set([
  "model",
  "agent",
  "session",
  "directory",
  "format",
  "output",
  "key",
  "name",
  "description",
  "mode",
  "provider",
  "theme",
  "limit",
  "config",
  "timeout",
  "base-url",
  "prompt",
  "log-level",
  "allow",
  "title",
  "url",
  "scope",
  "image",
  "command",
  "token",
  "host",
  "port",
  "days",
  "model-price",
]);

const BOOLEAN_FLAGS = new Set([
  "json",
  "yes",
  "help",
  "version",
  "verbose",
  "refresh",
  "all",
  "continue",
  "worktree",
  "dry-run",
  "force",
  "print-logs",
  "no-color",
  "debug",
  "purge",
  "sandbox",
  "sandbox-network",
  "local",
  "hidden",
]);

export interface Args {
  command?: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
  unknown: string[];
  raw: string[];
}

export function parseArgs(argv: string[]): Args {
  const result: Args = { positionals: [], flags: {}, unknown: [], raw: [...argv] };
  let index = 0;
  const take = (): string => {
    index++;
    const value = argv[index];
    if (value === undefined) throw new CodeAgentError("USAGE", "Missing value for option");
    return value;
  };

  while (index < argv.length) {
    const token = argv[index]!;
    if (token === "--") {
      result.positionals.push(...argv.slice(index + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const rawName = eq === -1 ? token.slice(2) : token.slice(2, eq);
      const name = rawName;
      let value: string | undefined = eq === -1 ? undefined : token.slice(eq + 1);
      if (VALUE_FLAGS.has(name)) {
        if (value === undefined) value = take();
        result.flags[name] = value;
      } else if (BOOLEAN_FLAGS.has(name)) {
        result.flags[name] = value === undefined ? true : value !== "false";
      } else {
        result.unknown.push(token);
        if (value === undefined && argv[index + 1] && !argv[index + 1]!.startsWith("-")) {
          result.flags[name] = argv[index + 1]!;
          index++;
        } else if (value !== undefined) {
          result.flags[name] = value;
        } else {
          result.flags[name] = true;
        }
      }
      index++;
      continue;
    }
    if (token.startsWith("-") && token !== "-") {
      const eq = token.indexOf("=");
      const short = token.slice(1, eq === -1 ? undefined : eq);
      const name = ALIASES[short];
      if (!name) {
        result.unknown.push(token);
        index++;
        continue;
      }
      if (VALUE_FLAGS.has(name)) {
        const value = eq === -1 ? take() : token.slice(eq + 1);
        result.flags[name] = value;
      } else {
        result.flags[name] = eq === -1 ? true : token.slice(eq + 1) !== "false";
      }
      index++;
      continue;
    }
    if (!result.command) {
      result.command = token;
    } else {
      result.positionals.push(token);
    }
    index++;
  }
  return result;
}

export function flag(args: Args, name: string): string | undefined {
  const value = args.flags[name];
  return typeof value === "string" ? value : undefined;
}

/** Values for a flag that may be repeated (`--image a.png --image b.png`). */
export function flagList(args: Args, name: string): string[] {
  const values: string[] = [];
  const prefix = `--${name}=`;
  for (let index = 0; index < args.raw.length; index++) {
    const token = args.raw[index]!;
    if (token === `--${name}`) {
      const next = args.raw[index + 1];
      if (next !== undefined && !next.startsWith("-")) values.push(next);
    } else if (token.startsWith(prefix)) {
      values.push(token.slice(prefix.length));
    }
  }
  return values;
}

export function bool(args: Args, name: string): boolean {
  return args.flags[name] === true || args.flags[name] === "true";
}

export function requireFlag(args: Args, name: string, hint?: string): string {
  const value = flag(args, name);
  if (!value) throw new CodeAgentError("USAGE", `Missing --${name}.${hint ? ` ${hint}` : ""}`);
  return value;
}

export function rejectUnknown(args: Args): void {
  if (args.unknown.length) {
    throw new CodeAgentError("USAGE", `Unknown option${args.unknown.length > 1 ? "s" : ""}: ${args.unknown.join(", ")}`, {
      hint: "Run `ca --help` for usage.",
    });
  }
}
