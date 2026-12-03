import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCompletionController } from "../src/tui/solid/controllers/completion.js";
import { parseFileLineRange, stripFileLineRange } from "../src/tui/prompt/parse.js";

test("completion offers built-in slash commands and project commands", () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-completion-"));
  try {
    const controller = createCompletionController(directory, [{ name: "review" }]);
    const result = controller.compute("/mo", 3);
    assert.ok(result?.items.includes("/model"));
    assert.ok(result?.items.includes("/models"));
    assert.ok(controller.compute("/fo", 3)?.items.includes("/fork"));
    assert.ok(controller.compute("/rev", 4)?.items.includes("/review"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("completion resolves @file mentions and image paths", () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-completion-"));
  try {
    mkdirSync(join(directory, "src"), { recursive: true });
    mkdirSync(join(directory, "assets"), { recursive: true });
    writeFileSync(join(directory, "src", "main.ts"), "export {};");
    writeFileSync(join(directory, "assets", "logo.png"), "image");

    const controller = createCompletionController(directory, []);
    const withAgents = createCompletionController(directory, [], ["build", "plan"]);
    const agentMention = withAgents.compute("@bu", 3);
    assert.ok(agentMention?.items.includes("@build"));
    const mention = controller.compute("@src/ma", 7);
    assert.ok(mention?.items.includes("@src/main.ts"));
    const fuzzyMention = controller.compute("@sm", 3);
    assert.ok(fuzzyMention?.items.includes("@src/main.ts"));
    assert.equal(fuzzyMention?.items[0], "@src/main.ts");
    const rangedMention = "@src/ma#12-18";
    assert.ok(controller.compute(rangedMention, rangedMention.length)?.items.includes("@src/main.ts#12-18"));
    const image = controller.compute("/image assets/lo", 16);
    assert.ok(image?.items.includes("assets/logo.png"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("OpenCode prompt parser preserves and strips file line ranges", () => {
  assert.deepEqual(parseFileLineRange("src/main.ts#12-18"), {
    base: "src/main.ts",
    lineRange: { startLine: 12, endLine: 18 },
  });
  assert.deepEqual(parseFileLineRange("src/main.ts#12-"), {
    base: "src/main.ts",
    lineRange: { startLine: 12, endLine: undefined },
  });
  assert.equal(stripFileLineRange("src/main.ts#12-18"), "src/main.ts");
  assert.equal(stripFileLineRange("src/main.ts#invalid"), "src/main.ts#invalid");
});

test("typing a lone slash opens the complete built-in slash command catalogue", () => {
  const controller = createCompletionController(process.cwd(), []);
  const result = controller.compute("/", 1);
  assert.ok(result);
  assert.equal(result.kind, "command");
  assert.equal(result.start, 0);
  assert.equal(result.end, 1);
  assert.ok(result.items.includes("/model"));
  assert.ok(result.items.includes("/settings"));
  assert.ok(result.items.includes("/quit"));
});

test("slash completion is dismissed after the user starts command arguments", () => {
  const controller = createCompletionController(process.cwd(), []);
  assert.equal(controller.compute("/model ", 7), undefined);
  assert.equal(controller.compute("please /model", 13), undefined);
});

test("slash completion follows the cursor and does not include text after it", () => {
  const controller = createCompletionController(process.cwd(), []);
  const result = controller.compute("/models --fast", 3);
  assert.ok(result);
  assert.ok(result.items.includes("/model"));
  assert.equal(result.end, 4);
});
