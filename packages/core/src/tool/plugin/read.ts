/**
 * CodeAgent adaptation of OpenCode packages/core/src/tool/plugin/read.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This first filesystem reader supports bounded text and directory pages; image/PDF ingestion,
 * virtual skills and instruction discovery are separate integration work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as ReadTool from "./read.js";

import { readdir, readFile, stat } from "node:fs/promises";
import { Buffer } from "node:buffer";
import { Effect, Schema } from "effect";
import * as Tool from "../../../../schema/src/tool.js";
import * as PermissionError from "../../permission/error.js";
import * as SafePath from "../../filesystem/safe-path.js";

export const name = "read";
export const MAX_READ_LINES = 2_000;
export const MAX_READ_BYTES = 200 * 1024;

export const Input = Schema.Struct({
  path: Schema.String.annotate({ description: "File or directory to read" }),
  offset: Schema.optionalKey(Schema.Number.annotate({ description: "1-based line or entry offset" })),
  limit: Schema.optionalKey(Schema.Number.annotate({ description: "Maximum lines or directory entries (default 2000)" })),
});

export const Output = Schema.Struct({
  type: Schema.Literals(["text", "directory"]),
  path: Schema.String,
  content: Schema.String,
  offset: Schema.Number,
  limit: Schema.Number,
  next: Schema.optionalKey(Schema.Number),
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

const error = (cause: unknown, path: string) => {
  if (cause instanceof Tool.Error) return cause;
  if (cause instanceof SafePath.OutsideWorkspaceError)
    return blocked(cause.resource, cause.message);
  if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
    return new Tool.Error({ message: `File not found: ${path}` });
  return new Tool.Error({
    message: cause instanceof Error ? `Unable to read ${path}: ${cause.message}` : `Unable to read ${path}: ${String(cause)}`,
  });
};

const page = (lines: ReadonlyArray<string>, offset: number, limit: number) => {
  const start = offset - 1;
  const selected: string[] = [];
  let bytes = 0;
  let index = start;
  for (; index < lines.length && selected.length < limit; index++) {
    const line = lines[index]!;
    const lineBytes = Buffer.byteLength(line, "utf8") + 1;
    if (lineBytes > MAX_READ_BYTES)
      throw new Tool.Error({ message: `Line ${index + 1} is too large to return in a single read` });
    if (bytes + lineBytes > MAX_READ_BYTES) break;
    bytes += lineBytes;
    selected.push(`${index + 1}: ${line}`);
  }
  return {
    content: selected.join("\n"),
    ...(index < lines.length ? { next: index + 1 } : {}),
  };
};

export const make = (directory: string): Tool.Info<typeof Input, typeof Output> => ({
  name,
  description: [
    "Read the contents of a file or directory.",
    "Text lines are prefixed with their 1-based line number. Directory entries are returned one per line.",
    "Use offset and limit to page through large files and directories.",
  ].join(" "),
  input: Input,
  output: Output,
  options: { permission: "read", codemode: false },
  execute: (input) =>
    Effect.tryPromise({
      try: async () => {
        const offset = input.offset ?? 1;
        const limit = input.limit ?? MAX_READ_LINES;
        if (!Number.isSafeInteger(offset) || offset < 1)
          throw new Tool.Error({ message: "Offset must be a positive integer" });
        if (!Number.isSafeInteger(limit) || limit < 1)
          throw new Tool.Error({ message: "Limit must be a positive integer" });
        const boundedLimit = Math.min(limit, MAX_READ_LINES);
        const target = await SafePath.resolveReadPath(directory, input.path);
        const info = await stat(target.absolute);
        if (info.isDirectory()) {
          const entries = (await readdir(target.absolute, { withFileTypes: true }))
            .map((entry) => entry.name + (entry.isDirectory() ? "/" : ""))
            .sort((left, right) => left.localeCompare(right));
          const result = page(entries, offset, boundedLimit);
          return {
            output: {
              type: "directory" as const,
              path: target.relative,
              content: result.content,
              offset,
              limit: boundedLimit,
              ...(result.next === undefined ? {} : { next: result.next }),
            },
            content: result.content,
          };
        }
        if (!info.isFile()) throw new Tool.Error({ message: `Not a regular file: ${input.path}` });
        const bytes = await readFile(target.absolute);
        if (bytes.includes(0)) throw new Tool.Error({ message: `Binary file cannot be read as text: ${input.path}` });
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Tool.Error({ message: `File is not valid UTF-8 text: ${input.path}` });
        }
        const lines = text.split(/\r\n|\n|\r/);
        if (text.endsWith("\n") || text.endsWith("\r")) lines.pop();
        const result = page(lines, offset, boundedLimit);
        return {
          output: {
            type: "text" as const,
            path: target.relative,
            content: result.content,
            offset,
            limit: boundedLimit,
            ...(result.next === undefined ? {} : { next: result.next }),
          },
          content: result.content,
        };
      },
      catch: (cause) => error(cause, input.path),
    }),
});
