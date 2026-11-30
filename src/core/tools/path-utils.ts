import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const DEFAULT_IGNORES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".next",
  ".turbo",
  ".DS_Store",
  "coverage",
  ".ferro",
  ".idea",
  ".vscode",
]);

export interface IgnoreMatcher {
  ignored(name: string, fullPath: string, isDirectory: boolean): boolean;
}

/** Minimal .gitignore matcher: plain names, globs, directory rules and negations. */
export function createIgnore(directory: string): IgnoreMatcher {
  const rules: { regex: RegExp; negate: boolean; dirOnly: boolean }[] = [];
  const roots = [directory];
  for (const root of roots) {
    const file = join(root, ".gitignore");
    if (!existsSync(file)) continue;
    for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
      let line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      let negate = false;
      if (line.startsWith("!")) {
        negate = true;
        line = line.slice(1);
      }
      let dirOnly = false;
      if (line.endsWith("/")) {
        dirOnly = true;
        line = line.slice(0, -1);
      }
      if (line.startsWith("/")) line = line.slice(1);
      const regex = globToRegex(line);
      rules.push({ regex, negate, dirOnly });
    }
  }
  return {
    ignored(name, fullPath, isDirectory): boolean {
      if (DEFAULT_IGNORES.has(name)) return true;
      const rel = relative(directory, fullPath).split("\\").join("/");
      let ignored = false;
      for (const rule of rules) {
        if (rule.dirOnly && !isDirectory) continue;
        if (rule.regex.test(rel) || rule.regex.test(name)) ignored = !rule.negate;
      }
      return ignored;
    },
  };
}

export function globToRegex(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]!;
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (char === "?") {
      out += "[^/]";
    } else if (char === "/") {
      out += "/";
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

export interface WalkOptions {
  maxFiles?: number;
  maxDepth?: number;
  signal?: AbortSignal;
}

export interface WalkedFile {
  path: string;
  relative: string;
  size: number;
  mtimeMs: number;
}

export function walkFiles(root: string, options: WalkOptions = {}): WalkedFile[] {
  const maxFiles = options.maxFiles ?? 2000;
  const maxDepth = options.maxDepth ?? 12;
  const ignore = createIgnore(root);
  const out: WalkedFile[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  while (queue.length && out.length < maxFiles) {
    if (options.signal?.aborted) break;
    const { dir, depth } = queue.shift()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (options.signal?.aborted) break;
      const full = join(dir, entry.name);
      const isDir = entry.isDirectory();
      if (ignore.ignored(entry.name, full, isDir)) continue;
      if (isDir) {
        if (depth + 1 <= maxDepth) queue.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile()) {
        try {
          const stat = statSync(full);
          if (stat.size > 5 * 1024 * 1024) continue;
          out.push({ path: full, relative: relative(root, full).split("\\").join("/"), size: stat.size, mtimeMs: stat.mtimeMs });
        } catch {
          continue;
        }
        if (out.length >= maxFiles) break;
      }
    }
  }
  return out;
}

export function isBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 4096);
  for (const byte of sample) {
    if (byte === 0) return true;
  }
  return false;
}

function canonicalDirectory(directory: string): string {
  const absolute = resolve(directory);
  try {
    return realpathSync.native(absolute);
  } catch {
    return absolute;
  }
}

/**
 * Resolve an existing target through symlinks. For a new file, canonicalize
 * the nearest existing parent first so a symlinked parent cannot hide an
 * escape outside the project root.
 */
export function resolveInDirectory(directory: string, input: string): string {
  const root = canonicalDirectory(directory);
  const expanded = input.startsWith("~/") ? join(process.env.HOME ?? root, input.slice(2)) : input;
  const absolute = isAbsolute(expanded) ? resolve(expanded) : resolve(root, expanded);
  let cursor = absolute;
  const suffix: string[] = [];

  for (;;) {
    try {
      return resolve(realpathSync.native(cursor), ...suffix);
    } catch (error) {
      try {
        const entry = lstatSync(cursor);
        if (entry.isSymbolicLink()) {
          throw new Error("Cannot safely resolve symbolic link: " + cursor, { cause: error });
        }
      } catch (statError) {
        const code = (statError as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR") throw statError;
      }

      const parent = dirname(cursor);
      if (parent === cursor) return resolve(cursor, ...suffix);
      suffix.unshift(basename(cursor));
      cursor = parent;
    }
  }
}

export function isWithinDirectory(directory: string, path: string): boolean {
  const root = canonicalDirectory(directory);
  const candidate = resolve(path);
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
}

export function relativeTo(directory: string, path: string): string {
  const rel = relative(canonicalDirectory(directory), path);
  return rel && !rel.startsWith("..") ? rel.split("\\").join("/") : path;
}
