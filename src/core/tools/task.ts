import { z } from "zod";
import { defineTool, type Tool } from "./types.js";
import { ToolError } from "./tool-error.js";

export const taskTool = defineTool({
  name: "task",
  description:
    "Delegate a focused, self-contained investigation or implementation to a subagent. The subagent has its own context and tools, and returns a written result. Use it to explore large areas without filling the main context.",
  schema: z.object({
    description: z.string().min(1).max(120).describe("Short task description (3-5 words)"),
    prompt: z.string().min(1).describe("Complete instructions for the subagent"),
    agent: z.string().optional().describe("Agent to use (default: general)"),
  }),
  async execute(input, context) {
    if (!context.spawnSubagent) throw new ToolError("Subagents are not available in this context");
    const approval = await context.permissions.ensure({
      sessionId: context.sessionId,
      action: "task",
      resource: input.agent ?? "general",
      title: `Subagent: ${input.description}`,
      details: input.prompt.slice(0, 2000),
    });
    if (!approval.allowed) {
      return { title: input.description, output: "Permission denied: subagent was not started.", isError: true, denied: true };
    }
    const result = await context.spawnSubagent({
      agent: input.agent,
      prompt: input.prompt,
      description: input.description,
    });
    return {
      title: `task: ${input.description}`,
      output: result || "(subagent returned no text)",
      metadata: { agent: input.agent ?? "general" },
    };
  },
});
