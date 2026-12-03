/**
 * CodeAgent adaptation of OpenCode's glob tool contract.
 * Uses bounded deterministic traversal and the new workspace path boundary.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as GlobTool from "./glob.js";

import { stat } from "node:fs/promises";
import { Effect, Schema } from "effect";
import * as Tool from "../../../../schema/src/tool.js";
import * as PermissionError from "../../permission/error.js";
import * as SafePath from "../../filesystem/safe-path.js";
import * as FileSearch from "../../filesystem/search.js";

export const name = "glob";
export const Input = Schema.Struct({
  pattern: Schema.String.annotate({ description: "Glob pattern, for example **/*.ts or src/*.{ts,tsx}" }),
  path: Schema.optionalKey(Schema.String.annotate({ description: "Directory to search, relative to the project root" })),
  limit: Schema.optionalKey(Schema.Number.annotate({ description: "Maximum matches to return (default 1000, maximum 5000)" })),
  includeHidden: Schema.optionalKey(Schema.Boolean.annotate({ description: "Include hidden files and directories" })),
});
export const Output = Schema.Struct({
  matches: Schema.Array(Schema.String),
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

export const make = (directory: string): Tool.Info<typeof Input, typeof Output> => ({
  name,
  description: [
    "Find files by glob pattern in the project.",
    "Supports **, *, ?, brace alternatives and character classes.",
    "Common generated directories and symbolic links are skipped; results are sorted and bounded.",
  ].join(" "),
  input: Input,
  output: Output,
  options: { permission: "glob", codemode: false },
  execute: (input) =>
    Effect.tryPromise({
      try: async () => {
        if (!input.pattern.trim()) throw new Tool.Error({ message: "Glob pattern must not be empty" });
        const limit = input.limit ?? 1_000;
        if (!Number.isSafeInteger(limit) || limit < 1)
          throw new Tool.Error({ message: "Limit must be a positive integer" });
        const boundedLimit = Math.min(limit, 5_000);
        const base = await SafePath.resolveReadPath(directory, input.path ?? ".");
        if (!(await stat(base.absolute)).isDirectory())
          throw new Tool.Error({ message: `Search path is not a directory: ${input.path ?? "."}` });
        const matcher = FileSearch.globToRegExp(input.pattern);
        const walked = await FileSearch.walkFiles(base.root, base.absolute, {
          includeHidden: input.includeHidden,
          maxDepth: 32,
          maxFiles: 50_000,
        });
        const found = walked.files.filter((file) => matcher.test(file.localPath));
        const matches = found.slice(0, boundedLimit).map((file) => file.path);
        const truncated = walked.truncated || found.length > boundedLimit;
        return {
          output: { matches, count: found.length, truncated, searched: base.relative },
          content: matches.length ? matches.join("\n") : "No files found.",
        };
      },
      catch: (cause) => mapError(cause, input.path ?? "."),
    }),
});
