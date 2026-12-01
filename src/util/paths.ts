import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { mkdirSync } from "node:fs";

export interface AppPaths {
  home: string;
  configDir: string;
  dataDir: string;
  cacheDir: string;
  stateDir: string;
  logDir: string;
  dbPath: string;
  authPath: string;
  agentsDir: string;
  commandsDir: string;
  pluginsDir: string;
  skillsDir: string;
  snapshotDir: string;
  worktreeDir: string;
  statePath: string;
  projectDataDir: string;
}

function envPath(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

function xdg(envName: string, fallback: string): string {
  const value = envPath(envName);
  if (value) return value;
  return join(homedir(), fallback);
}

let cached: AppPaths | undefined;

export function appPaths(): AppPaths {
  if (cached) return cached;
  const homeOverride = envPath("CODEAGENT_HOME");
  const home = homeOverride ? resolve(homeOverride) : homedir();
  const configDir = envPath("CODEAGENT_CONFIG_DIR")
    ? resolve(envPath("CODEAGENT_CONFIG_DIR")!)
    : homeOverride
      ? join(home, "config")
      : join(xdg("XDG_CONFIG_HOME", ".config"), "ca");
  const dataDir = envPath("CODEAGENT_DATA_DIR")
    ? resolve(envPath("CODEAGENT_DATA_DIR")!)
    : homeOverride
      ? join(home, "data")
      : join(xdg("XDG_DATA_HOME", join(".local", "share")), "ca");
  const cacheDir = envPath("CODEAGENT_CACHE_DIR")
    ? resolve(envPath("CODEAGENT_CACHE_DIR")!)
    : homeOverride
      ? join(home, "cache")
      : join(xdg("XDG_CACHE_HOME", ".cache"), "ca");
  const stateDir = envPath("CODEAGENT_STATE_DIR")
    ? resolve(envPath("CODEAGENT_STATE_DIR")!)
    : homeOverride
      ? join(home, "state")
      : join(xdg("XDG_STATE_HOME", join(".local", "state")), "ca");
  const dbOverride = envPath("CODEAGENT_DB");
  const dbPath = dbOverride
    ? dbOverride === ":memory:"
      ? dbOverride
      : isAbsolute(dbOverride)
        ? dbOverride
        : resolve(dataDir, dbOverride)
    : join(dataDir, "ca.db");
  cached = {
    home,
    configDir,
    dataDir,
    cacheDir,
    stateDir,
    logDir: join(dataDir, "logs"),
    dbPath,
    authPath: join(dataDir, "auth.json"),
    agentsDir: join(configDir, "agents"),
    commandsDir: join(configDir, "commands"),
    pluginsDir: join(configDir, "plugins"),
    skillsDir: join(configDir, "skills"),
    snapshotDir: join(dataDir, "snapshots"),
    worktreeDir: join(dataDir, "worktrees"),
    statePath: join(stateDir, "tui.json"),
    projectDataDir: join(resolve(process.cwd()), ".ca"),
  };
  return cached;
}

export function resetPathsCache(): void {
  cached = undefined;
}

export function ensureDir(path: string, mode = 0o700): string {
  mkdirSync(path, { recursive: true, mode });
  return path;
}

export function projectName(directory: string): string {
  return basename(resolve(directory)) || directory;
}
