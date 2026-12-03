/**
 * CodeAgent adaptation of OpenCode packages/core/src/tool/plugin/write.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Uses an atomic same-directory replacement after symlink-safe workspace resolution.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as WriteTool from "./write.js";

import { randomUUID } from "node:crypto";
import { lstat, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Effect, Schema } from "effect";
import * as Tool from "../../../../schema/src/tool.js";
import * as PermissionError from "../../permission/error.js";
import * as SafePath from "../../filesystem/safe-path.js";

export const name = "write";

export const Input = Schema.Struct({
  path: Schema.String.annotate({ description: "Path to the file to write" }),
  content: Schema.String.annotate({ description: "Complete file content" }),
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
  return new Tool.Error({
    message: cause instanceof Error ? `Unable to write ${path}: ${cause.message}` : `Unable to write ${path}: ${String(cause)}`,
  });
};

export const make = (directory: string): Tool.Info<typeof Input, typeof Output> => ({
  name,
  description: [
    "Create a new file or overwrite an existing file on the local filesystem.",
    "Missing parent directories are created automatically.",
    "Use edit for partial changes to an existing file.",
  ].join(" "),
  input: Input,
  output: Output,
  options: { permission: "edit", codemode: false },
  execute: (input) =>
    Effect.tryPromise({
      try: async () => {
        const target = await SafePath.resolveWritePath(directory, input.path);
        let existed = false;
        try {
          const info = await lstat(target.absolute);
          existed = info.isFile();
          if (!info.isFile()) throw new Error("Target is not a regular file");
        } catch (cause) {
          if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) throw cause;
        }

        const temporary = join(dirname(target.absolute), `.${basename(target.absolute)}.${randomUUID()}.tmp`);
        try {
          await writeFile(temporary, input.content, { encoding: "utf8", mode: 0o600, flag: "wx" });
          await rename(temporary, target.absolute);
        } catch (cause) {
          await unlink(temporary).catch(() => undefined);
          throw cause;
        }

        return {
          output: `${existed ? "Wrote" : "Created"} file successfully: ${target.relative}`,
          content: `${existed ? "Wrote" : "Created"} file successfully: ${target.relative}`,
        };
      },
      catch: (cause) => error(cause, input.path),
    }),
});
