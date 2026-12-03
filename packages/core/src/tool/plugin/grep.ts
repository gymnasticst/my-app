/**
 * CodeAgent adaptation of OpenCode's grep tool contract.
 * Performs bounded UTF-8 line search over the new workspace traversal layer.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as GrepTool from "./grep.js";

import { readFile, stat } from "node:fs/promises";
import { Effect, Schema } from "effect";
import * as Tool from "../../../../schema/src/tool.js";
import * as PermissionError from "../../permission/error.js";
import * as SafePath from "../../filesystem/safe-path.js";
import * as FileSearch from "../../filesystem/search.js";

export const name = "grep";
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_LINE_CHARS = 20_000;
const MAX_FILES = 10_000;

export const Input = Schema.Struct({
  pattern: Schema.String.annotate({ description: "Text or regular expression to search for" }),
  path: Schema.optionalKey(Schema.String.annotate({ description: "Directory to search, relative to the project root" })),
  glob: Schema.optionalKey(Schema.String.annotate({ description: "Optional glob filter, for example **/*.ts" })),
  caseSensitive: Schema.optionalKey(Schema.Boolean.annotate({ description: "Match case sensitively (default false)" })),
  literal: Schema.optionalKey(Schema.Boolean.annotate({ description: "Treat pattern as literal text (default false)" })),
  limit: Schema.optionalKey(Schema.Number.annotate({ description: "Maximum matching lines to return (default 200, maximum 1000)" })),
  includeHidden: Schema.optionalKey(Schema.Boolean.annotate({ description: "Include hidden files and directories" })),
});

const Match = Schema.Struct({
  path: Schema.String,
  line: Schema.Number,
  text: Schema.String,
});
export const Output = Schema.Struct({
  matches: Schema.Array(Match),
  count: Schema.Number,
  truncated: Schema.Boolean,
  searched: Schema.String,
});

const blocked = (resource: string, reason: string) =>
  new Tool.Error({
    message: reason,
    error: new PermissionError.BlockedError({
      rules: [{ action: "external_directory", resource, effect: "deny" }],
      permission: "external_directory",
      resources: [resource],
      reason,
    }),
  });

const mapError = (cause: unknown, path: string) => {
  if (cause instanceof Tool.Error) return cause;
  if (cause instanceof SafePath.OutsideWorkspaceError) return blocked(cause.resource, cause.message);
  return new Tool.Error({
    message: cause instanceof Error ? `Unable to search ${path}: ${cause.message}` : `Unable to search ${path}: ${String(cause)}`,
  });
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const compilePattern = (pattern: string, literal: boolean, caseSensitive: boolean) => {
  if (!pattern) throw new Tool.Error({ message: "Search pattern must not be empty" });
  if (pattern.length > 500) throw new Tool.Error({ message: "Search pattern is too long (maximum 500 characters)" });
  if (!literal && (/\(\?[=!<]/.test(pattern) || /\\[1-9]/.test(pattern) ||
    /\([^)]*[+*][^)]*\)[+*{]/.test(pattern) || /\([^)]*\|[^)]*\)[+*{]/.test(pattern)))
    throw new Tool.Error({ message: "Search pattern uses an unsupported high-complexity regular expression construct" });
  try {
    return new RegExp(literal ? escapeRegex(pattern) : pattern, caseSensitive ? "" : "i");
  } catch (cause) {
    throw new Tool.Error({
      message: `Invalid search pattern: ${cause instanceof Error ? cause.message : String(cause)}`,
    });
  }
};

const snippet = (line: string, index: number, matchLength: number) => {
  if (line.length <= 500) return line;
  const start = Math.max(0, index - 180);
  const end = Math.min(line.length, index + Math.max(1, matchLength) + 180);
  return (start > 0 ? "…" : "") + line.slice(start, end) + (end < line.length ? "…" : "");
};

export const make = (directory: string): Tool.Info<typeof Input, typeof Output> => ({
  name,
  description: [
    "Search file contents by text or regular expression.",
    "Returns matching lines with project-relative paths and 1-based line numbers.",
    "Supports an optional glob filter, case sensitivity and literal matching; binary and oversized files are skipped.",
  ].join(" "),
  input: Input,
  output: Output,
  options: { permission: "grep", codemode: false },
  execute: (input) =>
    Effect.tryPromise({
      try: async () => {
        const limit = input.limit ?? 200;
        if (!Number.isSafeInteger(limit) || limit < 1)
          throw new Tool.Error({ message: "Limit must be a positive integer" });
        const boundedLimit = Math.min(limit, 1_000);
        const matcher = compilePattern(input.pattern, input.literal === true, input.caseSensitive === true);
        const glob = input.glob ? FileSearch.globToRegExp(input.glob) : undefined;
        const base = await SafePath.resolveReadPath(directory, input.path ?? ".");
        if (!(await stat(base.absolute)).isDirectory())
          throw new Tool.Error({ message: `Search path is not a directory: ${input.path ?? "."}` });
        const walked = await FileSearch.walkFiles(base.root, base.absolute, {
          includeHidden: input.includeHidden,
          maxDepth: 32,
          maxFiles: MAX_FILES,
        });

        const matches: Array<{ path: string; line: number; text: string }> = [];
        let count = 0;
        for (const file of walked.files) {
          if (glob && !glob.test(file.localPath)) continue;
          let bytes;
          try {
            bytes = await readFile(file.absolute);
          } catch {
            continue;
          }
          if (bytes.length > MAX_FILE_BYTES || bytes.includes(0)) continue;
          let text: string;
          try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          } catch {
            continue;
          }
          const lines = text.split(/\r\n|\n|\r/);
          if (text.endsWith("\n") || text.endsWith("\r")) lines.pop();
          for (let index = 0; index < lines.length; index++) {
            const line = lines[index]!;
            if (line.length > MAX_LINE_CHARS) continue;
            const found = matcher.exec(line);
            if (!found) continue;
            count++;
            if (matches.length < boundedLimit)
              matches.push({ path: file.path, line: index + 1, text: snippet(line, found.index, found[0].length) });
            else break;
          }
          if (matches.length >= boundedLimit && count > boundedLimit) break;
        }

        return {
          output: {
            matches,
            count,
            truncated: walked.truncated || count > boundedLimit,
            searched: base.relative,
          },
          content: matches.length
            ? matches.map((match) => `${match.path}:${match.line}: ${match.text}`).join("\n")
            : "No matches found.",
        };
      },
      catch: (cause) => mapError(cause, input.path ?? "."),
    }),
});
