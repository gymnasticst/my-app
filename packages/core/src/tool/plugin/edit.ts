/**
 * CodeAgent adaptation of OpenCode packages/core/src/tool/plugin/edit.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Exact-match edits reject ambiguous matches and preserve all untouched source bytes.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as EditTool from "./edit.js";

import { randomUUID } from "node:crypto";
import { lstat, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Effect, Schema } from "effect";
import * as Tool from "../../../../schema/src/tool.js";
import * as PermissionError from "../../permission/error.js";
import * as SafePath from "../../filesystem/safe-path.js";

export const name = "edit";

export const Input = Schema.Struct({
  path: Schema.String.annotate({ description: "File to edit" }),
  oldString: Schema.String.annotate({ description: "Exact text to find and replace" }),
  newString: Schema.String.annotate({ description: "Replacement text; must differ from oldString" }),
  replaceAll: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Replace every occurrence. Defaults to false, which requires exactly one match.",
  }),
});

export const Output = Schema.String;

const blocked = (permission: string, resource: string, reason: string) =>
  new Tool.Error({
    message: reason,
    error: new PermissionError.BlockedError({
      rules: [{ action: permission, resource, effect: "deny" }],
      permission,
      resources: [resource],
      reason,
    }),
  });

const error = (cause: unknown, path: string) => {
  if (cause instanceof Tool.Error) return cause;
  if (cause instanceof SafePath.OutsideWorkspaceError)
    return blocked("external_directory", cause.resource, cause.message);
  if (cause instanceof SafePath.SymlinkWriteError)
    return blocked("edit", cause.resource, cause.message);
  if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
    return new Tool.Error({ message: `File not found: ${path}` });
  return new Tool.Error({
    message: cause instanceof Error ? `Unable to edit ${path}: ${cause.message}` : `Unable to edit ${path}: ${String(cause)}`,
  });
};

function occurrences(source: string, search: string) {
  const result: number[] = [];
  let offset = 0;
  while ((offset = source.indexOf(search, offset)) !== -1) {
    result.push(offset);
    offset += search.length;
  }
  return result;
}

export const make = (directory: string): Tool.Info<typeof Input, typeof Output> => ({
  name,
  description: [
    "Make a precise text replacement in an existing file.",
    "The oldString must match exactly once unless replaceAll is true.",
    "Use write to create files or replace their complete contents.",
  ].join(" "),
  input: Input,
  output: Output,
  options: { permission: "edit", codemode: false },
  execute: (input) =>
    Effect.tryPromise({
      try: async () => {
        if (!input.oldString) throw new Tool.Error({ message: "oldString must not be empty" });
        if (input.oldString === input.newString)
          throw new Tool.Error({ message: "oldString and newString must be different" });

        const target = await SafePath.resolveWritePath(directory, input.path);
        const info = await lstat(target.absolute);
        if (!info.isFile()) throw new Tool.Error({ message: `Not a regular file: ${input.path}` });

        const bytes = await readFile(target.absolute);
        if (bytes.includes(0)) throw new Tool.Error({ message: `Binary file cannot be edited as text: ${input.path}` });
        let source: string;
        try {
          source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Tool.Error({ message: `File is not valid UTF-8 text: ${input.path}` });
        }

        const matches = occurrences(source, input.oldString);
        if (matches.length === 0)
          throw new Tool.Error({ message: `Could not find the exact text in ${target.relative}` });
        if (!input.replaceAll && matches.length !== 1)
          throw new Tool.Error({
            message: `Found ${matches.length} matches for oldString in ${target.relative}; provide more surrounding context or set replaceAll to true`,
          });

        const updated = input.replaceAll
          ? source.split(input.oldString).join(input.newString)
          : source.slice(0, matches[0]) + input.newString + source.slice(matches[0]! + input.oldString.length);

        const temporary = join(dirname(target.absolute), `.${basename(target.absolute)}.${randomUUID()}.tmp`);
        try {
          await writeFile(temporary, updated, { encoding: "utf8", mode: info.mode & 0o777, flag: "wx" });
          await rename(temporary, target.absolute);
        } catch (cause) {
          await unlink(temporary).catch(() => undefined);
          throw cause;
        }

        const message = `Edited file successfully: ${target.relative}`;
        return { output: message, content: message };
      },
      catch: (cause) => error(cause, input.path),
    }),
});
