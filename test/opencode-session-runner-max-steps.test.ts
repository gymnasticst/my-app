import assert from "node:assert/strict";
import test from "node:test";
import { MAX_STEPS_PROMPT } from "../packages/core/src/session/runner/max-steps.js";

test("maximum-step prompt explicitly disables tools and requires a text-only handoff", () => {
  assert.match(MAX_STEPS_PROMPT, /maximum number of steps/i);
  assert.match(MAX_STEPS_PROMPT, /Tools are disabled/i);
  assert.match(MAX_STEPS_PROMPT, /Do NOT make any tool calls/i);
  assert.match(MAX_STEPS_PROMPT, /Respond with text only/i);
  assert.match(MAX_STEPS_PROMPT, /Summary of what has been accomplished/i);
  assert.match(MAX_STEPS_PROMPT, /remaining tasks that were not completed/i);
  assert.match(MAX_STEPS_PROMPT, /Recommendations for what should be done next/i);
});
