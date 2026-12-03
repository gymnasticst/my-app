import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appPaths, ensureDir } from "./paths.js";
import { compareVersions, isValidVersion } from "./version.js";

const PACKAGE_URL = "https://raw.githubusercontent.com/gymnasticst/my-app/main/package.json";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
}

interface UpdateCache {
  checkedAt: number;
  latestVersion: string;
}

export interface UpdateCheckOptions {
  cachePath?: string;
  now?: number;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}

function readCache(path: string): UpdateCache | undefined {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<UpdateCache>;
    if (
      typeof value.checkedAt === "number" &&
      Number.isFinite(value.checkedAt) &&
      typeof value.latestVersion === "string" &&
      isValidVersion(value.latestVersion)
    ) {
      return { checkedAt: value.checkedAt, latestVersion: value.latestVersion };
    }
  } catch {
    // Missing or malformed cache is treated as an empty cache.
  }
  return undefined;
}

function toResult(currentVersion: string, latestVersion: string): UpdateCheckResult {
  return {
    currentVersion,
    latestVersion,
    updateAvailable: compareVersions(latestVersion, currentVersion) > 0,
  };
}

function writeCache(path: string, cache: UpdateCache): void {
  ensureDir(dirname(path));
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(cache)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
}

/** Best-effort GitHub version check; bounded by a timeout and cached for 24 hours. */
export async function checkForUpdates(
  currentVersion: string,
  options: UpdateCheckOptions = {},
): Promise<UpdateCheckResult | undefined> {
  if (process.env.CODEAGENT_DISABLE_UPDATE_CHECK === "1") return undefined;

  const now = options.now ?? Date.now();
  const cachePath = options.cachePath ?? join(appPaths().cacheDir, "update-check.json");
  const cached = readCache(cachePath);
  if (
    cached &&
    cached.checkedAt <= now &&
    now - cached.checkedAt < CACHE_TTL_MS &&
    compareVersions(cached.latestVersion, currentVersion) > 0
  ) {
    return toResult(currentVersion, cached.latestVersion);
  }

  try {
    const fetcher = options.fetcher ?? fetch;
    const response = await fetcher(PACKAGE_URL, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json", "cache-control": "no-cache" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 2_000),
    });
    if (!response.ok) return cached ? toResult(currentVersion, cached.latestVersion) : undefined;

    const packageInfo: unknown = await response.json();
    if (!packageInfo || typeof packageInfo !== "object") return undefined;
    const latestVersion = (packageInfo as { version?: unknown }).version;
    if (typeof latestVersion !== "string" || !isValidVersion(latestVersion)) return undefined;

    writeCache(cachePath, { checkedAt: now, latestVersion });
    return toResult(currentVersion, latestVersion);
  } catch {
    // A network or cache failure must never prevent CodeAgent from starting.
    return cached ? toResult(currentVersion, cached.latestVersion) : undefined;
  }
}
