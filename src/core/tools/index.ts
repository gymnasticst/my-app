import type { Tool } from "./types.js";
import { fileTools } from "./file-tools.js";
import { bashTool } from "./bash.js";
import { webfetchTool } from "./webfetch.js";
import { todoTool } from "./todo.js";
import { taskTool } from "./task.js";

export function createBuiltinTools(): Tool[] {
  return [...fileTools, bashTool, webfetchTool, todoTool, taskTool];
}

export { ToolRegistry } from "./types.js";
export type { Tool, ToolContext, ToolResult } from "./types.js";
