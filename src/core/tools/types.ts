import { z } from "zod";
import type { Config } from "../config/schema.js";
import type { Logger } from "../../util/log.js";
import type { AskHandler, PermissionEngine } from "../permission/engine.js";
import type { Snapshot, SnapshotStore } from "../session/snapshots.js";
import type { TodoItem } from "../session/model.js";
import { ToolError } from "./tool-error.js";

export interface ToolResult {
  title?: string;
  output: string;
  metadata?: Record<string, unknown>;
  isError?: boolean;
  denied?: boolean;
}

export interface ToolContext {
  directory: string;
  sessionId: string;
  signal?: AbortSignal;
  sandbox?: boolean;
  sandboxNetwork?: boolean;
  config: Config;
  permissions: PermissionEngine;
  logger: Logger;
  snapshots?: SnapshotStore;
  snapshot?: Snapshot;
  ask?: AskHandler;
  getTodo?: () => TodoItem[];
  setTodo?: (todos: TodoItem[]) => void;
  spawnSubagent?: (input: { agent?: string; prompt: string; description: string }) => Promise<string>;
  onOutput?: (chunk: string, stream: "stdout" | "stderr") => void;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  parse(input: unknown): unknown;
  execute(input: unknown, context: ToolContext): Promise<ToolResult>;
}

export interface ToolSpec<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  execute: (input: z.infer<S>, context: ToolContext) => Promise<ToolResult>;
}

export function defineTool<S extends z.ZodType>(spec: ToolSpec<S>): Tool {
  const raw = z.toJSONSchema(spec.schema, { io: "input" }) as Record<string, unknown>;
  delete raw.$schema;
  const parse = (input: unknown): z.infer<S> => {
    const result = spec.schema.safeParse(input ?? {});
    if (!result.success) {
      const details = result.error.issues
        .map((issue) => `${issue.path.length ? issue.path.join(".") : "input"}: ${issue.message}`)
        .join("; ");
      throw new ToolError(`Invalid arguments for ${spec.name}: ${details}`);
    }
    return result.data;
  };
  return {
    name: spec.name,
    description: spec.description,
    parameters: raw,
    parse,
    execute: async (input: unknown, context: ToolContext): Promise<ToolResult> => {
      const parsed = parse(input);
      return spec.execute(parsed, context);
    },
  };
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  register(tool: Tool): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  all(): Tool[] {
    return [...this.tools.values()];
  }

  names(): string[] {
    return [...this.tools.keys()].sort();
  }

  allowed(enabled?: Record<string, boolean>): Tool[] {
    if (!enabled) return this.all();
    return this.all().filter((tool) => enabled[tool.name] !== false);
  }
}

export function requireString(value: string | undefined, label: string): string {
  if (!value || !value.trim()) throw new ToolError(`${label} is required`);
  return value;
}
