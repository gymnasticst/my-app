/**
 * Safe project-root path resolution for model-facing filesystem tools.
 * Symlink targets are resolved before reads and writes so lexical traversal
 * checks cannot be bypassed through an in-workspace symlink.
 */
export * as SafePath from "./safe-path.js";

import { lstat, mkdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

export class OutsideWorkspaceError extends Error {
  constructor(readonly resource: string) {
    super(`Path is outside the active workspace: ${resource}`);
    this.name = "OutsideWorkspaceError";
  }
}

export class SymlinkWriteError extends Error {
  constructor(readonly resource: string) {
    super(`Writing through a symbolic link is not allowed: ${resource}`);
    this.name = "SymlinkWriteError";
  }
}

export interface ResolvedPath {
  readonly root: string;
  readonly absolute: string;
  readonly relative: string;
}

export function isWithin(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function assertWithin(root: string, target: string, requested: string) {
  if (!isWithin(root, target)) throw new OutsideWorkspaceError(requested);
}

export async function resolveReadPath(root: string, input: string): Promise<ResolvedPath> {
  const rootReal = await realpath(root);
  const candidate = resolve(rootReal, input);
  assertWithin(rootReal, candidate, input);
  const absolute = await realpath(candidate);
  assertWithin(rootReal, absolute, input);
  return { root: rootReal, absolute, relative: relative(rootReal, absolute) || "." };
}

/**
 * Resolves a new or existing write target without creating directories through
 * an unvalidated symlink. The deepest existing ancestor is canonicalized
 * before the missing suffix is created.
 */
export async function resolveWritePath(root: string, input: string): Promise<ResolvedPath> {
  const rootReal = await realpath(root);
  const candidate = resolve(rootReal, input);
  assertWithin(rootReal, candidate, input);
  if (candidate === rootReal) throw new OutsideWorkspaceError(input);

  const parent = dirname(candidate);
  let ancestor = parent;
  while (true) {
    try {
      await lstat(ancestor);
      break;
    } catch (error) {
      if (!isNodeError(error) || error.code !== "ENOENT") throw error;
      const next = dirname(ancestor);
      if (next === ancestor) throw error;
      ancestor = next;
    }
  }

  const ancestorReal = await realpath(ancestor);
  assertWithin(rootReal, ancestorReal, input);
  const suffix = relative(ancestor, parent);
  const safeParent = resolve(ancestorReal, suffix);
  assertWithin(rootReal, safeParent, input);
  await mkdir(safeParent, { recursive: true });
  const parentReal = await realpath(safeParent);
  assertWithin(rootReal, parentReal, input);

  const absolute = resolve(parentReal, basename(candidate));
  assertWithin(rootReal, absolute, input);
  try {
    const stat = await lstat(absolute);
    if (stat.isSymbolicLink()) throw new SymlinkWriteError(input);
  } catch (error) {
    if (!isNodeError(error) || error.code !== "ENOENT") throw error;
  }
  return { root: rootReal, absolute, relative: relative(rootReal, absolute) };
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
