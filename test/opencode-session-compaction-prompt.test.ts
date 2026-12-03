import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPrompt,
  LEGACY_HEADING,
  NUDGE,
} from "../packages/core/src/session/compaction-prompt.js";

test("new compaction prompt contains the complete structured checkpoint template", () => {
  const prompt = buildPrompt(false);
  for (const heading of [
    "## Objective",
    "## Requirements",
    "## Decisions",
    "## Work State",
    "### Completed",
    "### Active",
    "### Blocked",
    "## Next Move",
    "## Relevant Files",
    "## Important Context",
  ]) assert.ok(prompt.includes(heading), "missing " + heading);
  assert.ok(prompt.includes("Do not continue the task or call tools."));
  assert.ok(prompt.includes("Return only the structured summary"));
  assert.ok(prompt.includes("the session ID"));
  assert.ok(!prompt.includes("this session's ID"));
});

test("checkpoint update prompt prioritizes newer history and reconciles work state", () => {
  const prompt = buildPrompt(true);
  assert.ok(prompt.startsWith("Update the existing checkpoint"));
  assert.ok(prompt.includes("Newer history always takes precedence"));
  assert.ok(prompt.includes("move completed work out of Active"));
  assert.ok(prompt.includes("`<conversation-checkpoint>`, `<summary>`, or `<recent-context>`"));
  assert.ok(!prompt.includes("earlier format that recorded far more detail"));
});

test("legacy checkpoint update asks for a one-time concise rewrite", () => {
  const prompt = buildPrompt(true, true);
  assert.ok(prompt.includes("earlier format that recorded far more detail"));
  assert.ok(prompt.includes("Keep its requirements, decisions, and open questions"));
  assert.equal(LEGACY_HEADING, "## Additional Context");
});

test("job-aware prompt uses session-specific wording and excludes extended wrappers", () => {
  const prompt = buildPrompt(true, false, true);
  assert.ok(prompt.includes("this session's ID"));
  assert.ok(prompt.includes("`<subagents>`, or `<background-work>`"));
});

test("nudge requests the exact summary template without tool use", () => {
  assert.ok(NUDGE.includes("Do not call tools"));
  assert.ok(NUDGE.includes("exact section headings"));
});
