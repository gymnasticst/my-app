import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  extractFileMentions,
  parseFileLineRange,
  selectFileLines,
} from "../src/core/context/instructions.js";

test("parses OpenCode file line selectors", () => {
  assert.deepEqual(parseFileLineRange("src/app.ts#20"), {
    base: "src/app.ts",
    lineRange: { startLine: 20, endLine: undefined },
  });
  assert.deepEqual(parseFileLineRange("src/app.ts#20-45"), {
    base: "src/app.ts",
    lineRange: { startLine: 20, endLine: 45 },
  });
  assert.deepEqual(parseFileLineRange("src/app.ts#20-"), {
    base: "src/app.ts",
    lineRange: { startLine: 20, endLine: undefined },
  });
  assert.deepEqual(parseFileLineRange("src/app.ts#0-5"), { base: "src/app.ts#0-5" });
  assert.deepEqual(parseFileLineRange("src/app.ts#not-a-range"), { base: "src/app.ts#not-a-range" });
});

test("selects requested source lines and keeps original line numbers", () => {
  const selected = selectFileLines("one\ntwo\nthree\nfour\nfive", { startLine: 2, endLine: 4 });
  assert.equal(selected.content, "// Lines 2-4 of 5 (requested)\n2: two\n3: three\n4: four");
  assert.deepEqual(selected.lineRange, { startLine: 2, endLine: 4, totalLines: 5 });
});

test("single line and oversized range selections stay within the file", () => {
  assert.equal(
    selectFileLines("one\ntwo\nthree", { startLine: 2 }).content,
    "// Lines 2-2 of 3\n2: two",
  );
  assert.equal(
    selectFileLines("one\ntwo\nthree", { startLine: 2, endLine: 99 }).content,
    "// Lines 2-3 of 3 (requested)\n2: two\n3: three",
  );
  assert.match(selectFileLines("one", { startLine: 3 }).error ?? "", /beyond end of file/);
});

test("extracts file mentions with independent line ranges", (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-mentions-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "app.ts"), "export const app = true;\n");

  const mentions = extractFileMentions(
    "Review @src/app.ts#1-4, then compare @src/app.ts#8 and @src/app.ts",
    root,
  );
  assert.equal(mentions.length, 3);
  assert.deepEqual(mentions.map((mention) => mention.token), [
    "src/app.ts#1-4",
    "src/app.ts#8",
    "src/app.ts",
  ]);
  assert.deepEqual(mentions[0]?.lineRange, { startLine: 1, endLine: 4 });
  assert.deepEqual(mentions[1]?.lineRange, { startLine: 8, endLine: undefined });
  assert.equal(mentions[2]?.lineRange, undefined);
});

test("extracts file mentions with long trailing punctuation without regex backtracking", (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-mentions-long-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "app.ts"), "export const app = true;\\n");

  const punctuation = "!".repeat(100_000);
  const mentions = extractFileMentions(`Review @src/app.ts${punctuation}`, root);
  assert.equal(mentions.length, 1);
  assert.equal(mentions[0]?.token, "src/app.ts");
});
