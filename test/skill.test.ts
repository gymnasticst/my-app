import assert from "node:assert/strict";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { PermissionEngine } from "../src/core/permission/engine.js";
import { createSkillTool } from "../src/core/tools/skill.js";
import type { ToolContext } from "../src/core/tools/types.js";

test("skill: checks the skill permission before returning its instructions", async () => {
  const config = ConfigSchema.parse({ permission: { skill: "deny" } });
  const context = {
    sessionId: "ses_skill",
    permissions: new PermissionEngine(config),
  } as unknown as ToolContext;
  const tool = createSkillTool([{ name: "review", body: "Sensitive review instructions" }]);

  const result = await tool.execute({ name: "review" }, context);

  assert.equal(result.denied, true);
  assert.match(result.output, /Permission denied/);
  assert.doesNotMatch(result.output, /Sensitive review instructions/);
});
