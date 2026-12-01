import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

const SENSITIVE = /(api[-_]?key|authorization|token|secret|password|cookie)/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[deep]";
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE.test(key) && typeof val === "string" ? "«redacted»" : redact(val, depth + 1);
    }
    return out;
  }
  return value;
}

let level: LogLevel = (process.env.CODEAGENT_LOG_LEVEL ?? process.env.FERRO_LOG_LEVEL ?? "info") as LogLevel;
if (!(level in ORDER)) level = "info";
let file: string | undefined = process.env.CODEAGENT_LOG_FILE ?? process.env.FERRO_LOG_FILE;
let stderr = (process.env.CODEAGENT_LOG_STDERR ?? process.env.FERRO_LOG_STDERR) === "1";

export function setLogLevel(next: LogLevel): void {
  level = next;
}

export function setLogFile(path: string): void {
  file = path;
}

export function logFilePath(): string | undefined {
  return file;
}

export function setLogTarget(options: { file?: string; stderr?: boolean; level?: LogLevel }): void {
  if (options.file !== undefined) file = options.file;
  if (options.stderr !== undefined) stderr = options.stderr;
  if (options.level) level = options.level;
}

function write(entryLevel: LogLevel, namespace: string, message: string, bindings: Record<string, unknown>, fields?: Record<string, unknown>): void {
  if (ORDER[entryLevel] < ORDER[level] || level === "silent") return;
  const payload = {
    ts: new Date().toISOString(),
    level: entryLevel,
    namespace,
    message,
    ...redact({ ...bindings, ...(fields ?? {}) }) as Record<string, unknown>,
  };
  const line = `${JSON.stringify(payload)}\n`;
  if (stderr) {
    process.stderr.write(line);
    return;
  }
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    appendFileSync(file, line, { mode: 0o600 });
  } catch {
    // Logging must never break the agent.
  }
}

export function createLogger(namespace: string, bindings: Record<string, unknown> = {}): Logger {
  return {
    debug: (message, fields) => write("debug", namespace, message, bindings, fields),
    info: (message, fields) => write("info", namespace, message, bindings, fields),
    warn: (message, fields) => write("warn", namespace, message, bindings, fields),
    error: (message, fields) => write("error", namespace, message, bindings, fields),
    child: (extra) => createLogger(namespace, { ...bindings, ...extra }),
  };
}

export const rootLogger = createLogger("codeagent");
