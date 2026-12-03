/**
 * Shared bounded workspace traversal for the new glob and grep tools.
 * Traversal is deterministic, ignores common generated directories and never follows symlinks.
 */
export * as FileSearch from "./search.js";

import { readdir } from "node:fs/promises";
import { relative, sep } from "node:path";

export interface FileEntry {
  readonly absolute: string;
  /** Path relative to the project root, normalized to forward slashes. */
  readonly path: string;
  /** Path relative to the selected search directory, normalized to forward slashes. */
  readonly localPath: string;
}

export interface WalkOptions {
  readonly includeHidden?: boolean;
  readonly maxDepth?: number;
  readonly maxFiles?: number;
}

export interface WalkResult {
  readonly files: ReadonlyArray<FileEntry>;
  readonly truncated: boolean;
}

const ALWAYS_IGNORED = new Set([".git", "node_modules"]);

export function normalizeSearchPath(value: string) {
  return value.split(sep).join("/").replace(/^\.\//, "");
}

/** Convert recursive and segment wildcards, brace alternatives and character classes to an anchored matcher. */
export function globToRegExp(pattern: string): RegExp {
  const value = pattern.replaceAll("\\", "/").replace(/^\.\//, "");
  let source = "^";
  for (let index = 0; index < value.length; index++) {
    const character = value[index]!;
    if (character === "*" && value[index + 1] === "*") {
      index++;
      if (value[index + 1] === "/") {
        index++;
        source += "(?:.*/)?";
      } else {
        source += ".*";
      }
      continue;
    }
    if (character === "*") {
      source += "[^/]*";
      continue;
    }
    if (character === "?") {
      source += "[^/]";
      continue;
    }
    if (character === "[") {
      const end = value.indexOf("]", index + 1);
      if (end > index + 1) {
        let body = value.slice(index + 1, end);
        if (body.startsWith("!")) body = "^" + body.slice(1);
        source += "[" + body.replaceAll("\\", "\\\\") + "]";
        index = end;
        continue;
      }
    }
    if (character === "{") {
      const end = value.indexOf("}", index + 1);
      if (end > index + 1) {
        const alternatives = value.slice(index + 1, end).split(",").map(escapeRegex);
        source += "(?:" + alternatives.join("|") + ")";
        index = end;
        continue;
      }
    }
    source += escapeRegex(character);
  }
  return new RegExp(source + "$");
}

function escapeRegex(value: string) {
  return value.replace(/[.+^$()|{}\\]/g, "\\$&");
}

export async function walkFiles(root: string, base: string, options: WalkOptions = {}): Promise<WalkResult> {
  const maxDepth = options.maxDepth ?? 32;
  const maxFiles = options.maxFiles ?? 20_000;
  const includeHidden = options.includeHidden === true;
  const files: FileEntry[] = [];
  const stack: Array<{ absolute: string; depth: number }> = [{ absolute: base, depth: 0 }];
  let truncated = false;

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > maxDepth) {
      truncated = true;
      continue;
    }
    let entries;
    try {
      entries = await readdir(current.absolute, { withFileTypes: true });
    } catch (error) {
      if (isSkippable(error)) continue;
      throw error;
    }
    entries.sort((left, right) => right.name.localeCompare(left.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (!includeHidden && entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (ALWAYS_IGNORED.has(entry.name)) continue;
        stack.push({ absolute: joinPath(current.absolute, entry.name), depth: current.depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      if (files.length >= maxFiles) {
        truncated = true;
        return { files, truncated };
      }
      const absolute = joinPath(current.absolute, entry.name);
      files.push({
        absolute,
        path: normalizeSearchPath(relative(root, absolute)),
        localPath: normalizeSearchPath(relative(base, absolute)),
      });
    }
  }
  files.sort((left, right) => left.path.localeCompare(right.path));
  return { files, truncated };
}

function joinPath(left: string, right: string) {
  return left.endsWith("/") ? left + right : left + "/" + right;
}

function isSkippable(error: unknown) {
  return error instanceof Error && "code" in error &&
    ["ENOENT", "EACCES", "EPERM", "ENOTDIR"].includes(String(error.code));
}
