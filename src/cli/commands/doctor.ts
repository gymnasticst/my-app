import { accessSync, constants, existsSync, mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { bool, flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { appPaths, ensureDir } from "../../util/paths.js";
import { loadConfig } from "../../core/config/loader.js";
import { ProviderRegistry } from "../../core/providers/registry.js";
import { SessionStore } from "../../core/session/db.js";
import { checkAuthFilePermissions, authFilePath } from "../../core/auth/store.js";
import { getGitInfo } from "../../util/git.js";
import { which } from "../../util/process.js";
import { VERSION } from "../../brand.js";
import { CodeAgentError } from "../../util/errors.js";

type Status = "ok" | "warn" | "fail";
interface Check {
  name: string;
  status: Status;
  detail: string;
  hint?: string;
}

export async function doctorCommand(args: Args): Promise<number> {
  const checks: Check[] = [];
  const paths = appPaths();
  const directory = process.cwd();

  const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
  const nodeSupported = (nodeMajor ?? 0) > 22 || ((nodeMajor ?? 0) === 22 && (nodeMinor ?? 0) >= 5);
  checks.push({
    name: "node",
    status: nodeSupported ? "ok" : "fail",
    detail: `${process.version} (${process.platform} ${process.arch})`,
    hint: nodeSupported ? undefined : "Ferro requires Node 22.5+ with node:sqlite (Node 24 recommended).",
  });

  try {
    await import("node:sqlite");
    checks.push({ name: "sqlite", status: "ok", detail: "node:sqlite available" });
  } catch (error) {
    checks.push({ name: "sqlite", status: "fail", detail: error instanceof Error ? error.message : String(error) });
  }

  let loaded;
  try {
    loaded = loadConfig({ directory });
    checks.push({
      name: "config",
      status: "ok",
      detail: loaded.sources.length ? `${loaded.sources.length} source(s)` : "defaults (no config file)",
      hint: loaded.warnings.length ? loaded.warnings.join("; ") : undefined,
    });
  } catch (error) {
    checks.push({ name: "config", status: "fail", detail: error instanceof Error ? error.message : String(error) });
  }

  for (const [label, path] of [
    ["config dir", paths.configDir],
    ["data dir", paths.dataDir],
    ["log dir", paths.logDir],
  ] as const) {
    try {
      ensureDir(path);
      accessSync(path, constants.W_OK);
      checks.push({ name: label, status: "ok", detail: path });
    } catch (error) {
      checks.push({ name: label, status: "fail", detail: `${path} is not writable`, hint: String(error) });
    }
  }

  try {
    const store = new SessionStore();
    const sessions = store.listSessions({ allDirectories: true, limit: 1 });
    const count = store.listSessions({ allDirectories: true, limit: 5000 }).length;
    checks.push({ name: "database", status: "ok", detail: `${store.path} (${count} sessions)` });
    store.close();
    void sessions;
  } catch (error) {
    checks.push({ name: "database", status: "fail", detail: error instanceof Error ? error.message : String(error) });
  }

  if (loaded) {
    const registry = new ProviderRegistry(loaded.config);
    const infos = registry.info();
    const withKeys = infos.filter((info) => info.configured);
    checks.push({
      name: "providers",
      status: withKeys.length ? "ok" : "warn",
      detail: withKeys.length ? withKeys.map((info) => info.id).join(", ") : "no credentials found",
      hint: withKeys.length ? undefined : "Run `ferro auth login <provider>` or export OPENAI_API_KEY.",
    });
    if (loaded.config.model) {
      try {
        const model = registry.resolveModel();
        checks.push({
          name: "model",
          status: "ok",
          detail: `${model.ref} (context ${model.contextLimit})`,
        });
      } catch (error) {
        checks.push({ name: "model", status: "warn", detail: error instanceof Error ? error.message : String(error) });
      }
    } else {
      checks.push({ name: "model", status: "warn", detail: "no model configured", hint: "ferro config set model openai/gpt-4o" });
    }
    const mcpCount = Object.keys(loaded.config.mcp ?? {}).length;
    checks.push({ name: "mcp", status: "ok", detail: mcpCount ? `${mcpCount} server(s) configured` : "none configured" });
  }

  try {
    const gitInfo = await getGitInfo(directory);
    checks.push({
      name: "git",
      status: "ok",
      detail: gitInfo.isRepo ? `${gitInfo.root} (${gitInfo.branch ?? "detached"})` : "not a repository (git tools still work)",
    });
  } catch (error) {
    checks.push({ name: "git", status: "warn", detail: String(error) });
  }

  const rg = await which("rg");
  checks.push({ name: "ripgrep", status: rg ? "ok" : "warn", detail: rg ?? "not installed; grep falls back to built-in search" });
  const shell = process.env.SHELL ?? "/bin/bash";
  checks.push({
    name: "shell",
    status: existsSync(shell) ? "ok" : "warn",
    detail: shell,
  });

  const authWarnings = checkAuthFilePermissions();
  checks.push({
    name: "auth file",
    status: existsSync(authFilePath()) ? (authWarnings.length ? "warn" : "ok") : "ok",
    detail: authWarnings.length ? authWarnings.join("; ") : existsSync(authFilePath()) ? "mode 0600" : "not created yet",
  });

  try {
    const probe = join(paths.dataDir, `.write-test-${process.pid}`);
    ensureDir(paths.dataDir);
    writeFileSync(probe, "ok");
    unlinkSync(probe);
    checks.push({ name: "write access", status: "ok", detail: paths.dataDir });
  } catch (error) {
    checks.push({ name: "write access", status: "fail", detail: String(error) });
  }

  if (bool(args, "json")) {
    process.stdout.write(`${JSON.stringify({ version: VERSION, checks }, null, 2)}\n`);
  } else {
    const symbol: Record<Status, string> = { ok: ui.success("✓"), warn: ui.warning("!"), fail: ui.error("✗") };
    process.stdout.write(
      `${table(
        ["check", "", "detail"],
        checks.map((check) => [check.name, symbol[check.status], check.detail + (check.hint ? `\n      ${ui.muted(check.hint)}` : "")]),
      )}\n`,
    );
    const failures = checks.filter((check) => check.status === "fail").length;
    const warnings = checks.filter((check) => check.status === "warn").length;
    process.stdout.write(
      `${failures ? ui.error(`${failures} failure(s)`) : ui.success("all critical checks passed")}${warnings ? ui.warning(`, ${warnings} warning(s)`) : ""}\n`,
    );
  }
  return checks.some((check) => check.status === "fail") ? 1 : 0;
}

export function doctorHelp(): string {
  return `Usage: ferro doctor [--json]

Checks Node and node:sqlite, config parsing, directories, database, provider
credentials, the configured model, git, ripgrep, shell and the auth file mode.`;
}

export function dbPath(): string {
  return appPaths().dbPath;
}

export function ensureRunDirectory(): string {
  const directory = flag({ positionals: [], flags: {}, unknown: [], raw: [] } as Args, "directory") ?? process.cwd();
  mkdirSync(directory, { recursive: true });
  return directory;
}

export { CodeAgentError };
