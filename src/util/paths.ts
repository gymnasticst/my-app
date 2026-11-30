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
  const homeOverride = envPath("FERRO_HOME");
  const home = homeOverride ? resolve(homeOverride) : homedir();
  const configDir = envPath("FERRO_CONFIG_DIR")
    ? resolve(envPath("FERRO_CONFIG_DIR")!)
    : homeOverride
      ? join(home, "config")
      : join(xdg("XDG_CONFIG_HOME", ".config"), "ferro");
  const dataDir = envPath("FERRO_DATA_DIR")
    ? resolve(envPath("FERRO_DATA_DIR")!)
    : homeOverride
      ? join(home, "data")
      : join(xdg("XDG_DATA_HOME", join(".local", "share")), "ferro");
  const cacheDir = envPath("FERRO_CACHE_DIR")
    ? resolve(envPath("FERRO_CACHE_DIR")!)
    : homeOverride
      ? join(home, "cache")
      : join(xdg("XDG_CACHE_HOME", ".cache"), "ferro");
  const stateDir = envPath("FERRO_STATE_DIR")
    ? resolve(envPath("FERRO_STATE_DIR")!)
    : homeOverride
      ? join(home, "state")
      : join(xdg("XDG_STATE_HOME", join(".local", "state")), "ferro");
  const dbOverride = envPath("FERRO_DB");
  const dbPath = dbOverride
    ? dbOverride === ":memory:"
      ? dbOverride
      : isAbsolute(dbOverride)
        ? dbOverride
        : resolve(dataDir, dbOverride)
    : join(dataDir, "ferro.db");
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
    projectDataDir: join(resolve(process.cwd()), ".ferro"),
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
