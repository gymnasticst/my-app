/**
 * Initial direct filesystem tool catalog for the new Tool Registry.
 * Built-ins are constructed per project directory; no legacy src/core tool code is imported.
 */
export * as BuiltinTools from "./builtins.js";

import { Effect } from "effect";
import type { Interface as ToolRegistry } from "../tool.js";
import * as ReadTool from "./plugin/read.js";
import * as WriteTool from "./plugin/write.js";
import * as EditTool from "./plugin/edit.js";
import * as GlobTool from "./plugin/glob.js";
import * as GrepTool from "./plugin/grep.js";

export const registerFilesystem = (registry: Pick<ToolRegistry, "register">, directory: string) =>
  Effect.forEach(
    [ReadTool.make(directory), WriteTool.make(directory), EditTool.make(directory), GlobTool.make(directory), GrepTool.make(directory)],
    (tool) => registry.register(tool),
    { concurrency: 1 },
  );
