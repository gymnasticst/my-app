import { z } from "zod";
import { defineTool, type Tool } from "./types.js";
import { ToolError } from "./tool-error.js";
import type { SkillDefinition } from "../commands/loader.js";

export function createSkillTool(skills: SkillDefinition[]): Tool {
  return defineTool({
    name: "skill",
    description:
      "Load the full instructions of a project skill by name. Skills are listed in the system prompt; load one before doing work it covers.",
    schema: z.object({
      name: z.string().min(1).describe("Skill name, exactly as listed in the system prompt"),
    }),
    async execute(input, context): Promise<{ title: string; output: string; isError?: boolean; denied?: boolean }> {
      const approval = await context.permissions.ensure({
        sessionId: context.sessionId,
        action: "skill",
        resource: input.name,
        title: `Load skill: ${input.name}`,
      });
      if (!approval.allowed) {
        return { title: `skill ${input.name}`, output: `Permission denied: loading skill "${input.name}" is not allowed.`, isError: true, denied: true };
      }
      const skill = skills.find((entry) => entry.name === input.name);
      if (!skill) {
        const available = skills.map((entry) => entry.name).join(", ") || "none";
        throw new ToolError(`Unknown skill "${input.name}". Available skills: ${available}.`);
      }
      const header = `# Skill: ${skill.name}\n\n${skill.body}`;
      const source = skill.source ? `\n\n(Skill file: ${skill.source})` : "";
      return { title: `skill ${skill.name}`, output: `${header}${source}` };
    },
  });
}
