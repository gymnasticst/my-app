import { z } from "zod";
import { defineTool, type Tool } from "./types.js";
import { ToolError } from "./tool-error.js";
import type { TodoItem } from "../session/model.js";

const TodoSchema = z.object({
  content: z.string().min(1).describe("What needs to be done"),
  status: z.enum(["pending", "in_progress", "completed", "cancelled"]).describe("Current status"),
  priority: z.enum(["high", "medium", "low"]).optional(),
});

export const todoTool = defineTool({
  name: "todo",
  description:
    "Replace the session task list. Use it to plan multi-step work and keep the user informed. Exactly one item should be in_progress at a time.",
  schema: z.object({
    todos: z.array(TodoSchema).max(50).describe("The full task list (replaces the previous one)"),
  }),
  async execute(input, context) {
    if (!context.setTodo) throw new ToolError("Task list is not available in this context");
    const todos = input.todos as TodoItem[];
    context.setTodo(todos);
    const symbols: Record<string, string> = { pending: " ", in_progress: ">", completed: "x", cancelled: "-" };
    const lines = todos.map((todo) => `[${symbols[todo.status] ?? " "}] ${todo.content}${todo.priority === "high" ? " (!)" : ""}`);
    const open = todos.filter((todo) => todo.status === "pending" || todo.status === "in_progress").length;
    return {
      title: `${open} open task${open === 1 ? "" : "s"}`,
      output: lines.join("\n") || "(task list cleared)",
      metadata: { todos },
    };
  },
});
