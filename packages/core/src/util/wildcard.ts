/**
 * Adapted from OpenCode packages/core/src/util/wildcard.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as Wildcard from "./wildcard.js";

/** Windows matches without case by default; ignoreCase overrides that per call. */
export function match(input: string, pattern: string, ignoreCase = process.platform === "win32") {
  const normalized = input.replaceAll("\\", "/");
  let escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");

  if (escaped.endsWith(" .*")) escaped = escaped.slice(0, -3) + "( .*)?";

  return new RegExp("^" + escaped + "$", ignoreCase ? "si" : "s").test(normalized);
}
