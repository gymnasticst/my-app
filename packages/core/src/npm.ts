/**
 * Adapted from OpenCode packages/util/src/npm.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Ports the package-cache installation/resolution boundary used by provider loading.
 * Git packages, version-following, generation rollback and cache collection are not
 * part of this initial runtime slice.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { Context, Effect, Layer, Schema } from "effect";

const exec = promisify(execFile);
const installs = new Map<string, Promise<Package>>();

export interface Package {
  readonly directory: string;
  readonly name: string;
  readonly specifier: string;
}

export interface Target {
  readonly name: string;
  readonly install: string;
}

export class InstallFailedError extends Schema.TaggedError<InstallFailedError>()(
  "Npm.InstallFailedError",
  { package: Schema.String, reason: Schema.String },
) {
  override get message() {
    return `Failed to install provider package ${this.package}: ${this.reason}`;
  }
}

export class ResolveFailedError extends Schema.TaggedError<ResolveFailedError>()(
  "Npm.ResolveFailedError",
  { package: Schema.String, directory: Schema.String, reason: Schema.String },
) {
  override get message() {
    return `Failed to resolve provider package ${this.package} from ${this.directory}: ${this.reason}`;
  }
}

export interface Interface {
  readonly add: (specifier: string) => Effect.Effect<Package, InstallFailedError>;
  readonly resolve: (specifier: string, directory: string) => Effect.Effect<string, ResolveFailedError>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Npm") {}

export function target(specifier: string): Target {
  const parts = specifier.split("/");
  const packagePart = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
  const versionIndex = packagePart.lastIndexOf("@");
  const hasVersion = versionIndex > (packagePart.startsWith("@") ? 1 : 0);
  const name = hasVersion ? packagePart.slice(0, versionIndex) : packagePart;
  const requested = hasVersion ? packagePart : name;
  return {
    name,
    install: name === "@opencode/ai" && !hasVersion ? "@opencode/ai@2.4.3" : requested,
  };
}

const cacheDirectory = () =>
  process.env.CODEAGENT_NPM_CACHE ??
  join(process.env.CODEAGENT_DATA_DIR ?? join(homedir(), ".local", "share", "ca"), "npm");

const directory = (install: string) =>
  join(cacheDirectory(), createHash("sha256").update(install).digest("hex").slice(0, 20));

// Resolve from the cache prefix with Node's ESM conditions. The upstream @opencode/ai
// package exports TypeScript entrypoints for "import" and intentionally has no CommonJS export.
const resolveFromCache = async (specifier: string, root: string): Promise<string> => {
  await mkdir(root, { recursive: true });
  const resolverPath = join(root, ".codeagent-resolver.mjs");
  await writeFile(
    resolverPath,
    "export const resolve = (specifier) => import.meta.resolve(specifier);\\n",
    { flag: "wx" },
  ).catch((cause) => {
    if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
  });
  const resolver = await import(pathToFileURL(resolverPath).href) as {
    resolve(specifier: string): string;
  };
  return fileURLToPath(resolver.resolve(specifier));
};

/**
 * npm writes node_modules incrementally, so two CodeAgent processes must not
 * install into the same cache prefix at once. The lock is cross-process and
 * stale locks are reclaimed only after the npm command's maximum runtime.
 */
const acquireInstallLock = async (root: string): Promise<() => Promise<void>> => {
  const lock = `${root}.install-lock`;
  const deadline = Date.now() + 190_000;
  await mkdir(dirname(root), { recursive: true });

  for (;;) {
    try {
      await mkdir(lock);
      return async () => rm(lock, { recursive: true, force: true });
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
      const info = await stat(lock).catch(() => undefined);
      if (info && Date.now() - info.mtimeMs > 240_000) {
        await rm(lock, { recursive: true, force: true });
        continue;
      }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for provider package cache lock: ${root}`);
      await sleep(100);
    }
  }
};

const resolve = (specifier: string, root: string) =>
  Effect.tryPromise({
    try: async () => {
      const release = await acquireInstallLock(root);
      try {
        return await resolveFromCache(specifier, root);
      } finally {
        await release();
      }
    },
    catch: (cause) => new ResolveFailedError({
      package: specifier,
      directory: root,
      reason: cause instanceof Error ? cause.message : String(cause),
    }),
  });

const add = (specifier: string): Effect.Effect<Package, InstallFailedError> =>
  Effect.tryPromise({
    try: async () => {
      const parsed = target(specifier);
      const root = directory(parsed.install);
      const pending = installs.get(root);
      if (pending) return pending;
      const task = (async () => {
        const release = await acquireInstallLock(root);
        try {
          try {
            await resolveFromCache(specifier, root);
            return { directory: root, name: parsed.name, specifier: parsed.install };
          } catch {
            // A previous interrupted npm process may have left a partial prefix.
          }
          await mkdir(root, { recursive: true });
          await rm(join(root, "node_modules"), { recursive: true, force: true });
          const command = process.platform === "win32" ? "npm.cmd" : "npm";
          const args = [
            "install",
            "--prefix", root,
            "--no-save",
            "--no-package-lock",
            "--no-audit",
            "--no-fund",
            "--prefer-offline",
            ...(process.env.CODEAGENT_ALLOW_PROVIDER_INSTALL_SCRIPTS === "1" ? [] : ["--ignore-scripts"]),
            parsed.install,
          ];
          try {
            await exec(command, args, {
              timeout: 180_000,
              maxBuffer: 16 * 1024 * 1024,
              windowsHide: true,
              shell: process.platform === "win32",
            });
            await resolveFromCache(specifier, root);
            return { directory: root, name: parsed.name, specifier: parsed.install };
          } catch (cause) {
            const detail = cause instanceof Error ? cause.message : String(cause);
            throw new Error(detail);
          }
        } finally {
          await release();
        }
      })();
      installs.set(root, task);
      try {
        return await task;
      } finally {
        installs.delete(root);
      }
    },
    catch: (cause) => new InstallFailedError({
      package: specifier,
      reason: cause instanceof Error ? cause.message : String(cause),
    }),
  });

export const make = (): Interface => ({ add, resolve });
export const live = Layer.succeed(Service, make());
