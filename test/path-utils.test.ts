import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isWithinDirectory, relativeTo, resolveInDirectory } from "../src/core/tools/path-utils.js";

test("paths: resolves symlinked files to their physical target", (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-paths-"));
  const project = join(root, "project");
  const outside = join(root, "outside");
  mkdirSync(project);
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "private");
  symlinkSync(outside, join(project, "linked"), "dir");
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const resolved = resolveInDirectory(project, "linked/secret.txt");
  assert.equal(readFileSync(resolved, "utf8"), "private");
  assert.equal(isWithinDirectory(project, resolved), false);
  assert.equal(relativeTo(project, resolved), resolved);
});

test("paths: canonicalizes new files beneath a symlinked parent", (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-paths-"));
  const project = join(root, "project");
  const outside = join(root, "outside");
  mkdirSync(project);
  mkdirSync(outside);
  symlinkSync(outside, join(project, "linked"), "dir");
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const resolved = resolveInDirectory(project, "linked/new/file.txt");
  assert.equal(resolved, join(outside, "new", "file.txt"));
  assert.equal(isWithinDirectory(project, resolved), false);
});

test("paths: normal project paths remain relative and inside the root", (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-paths-"));
  const project = join(root, "project");
  mkdirSync(project);
  writeFileSync(join(project, "main.ts"), "ok");
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const resolved = resolveInDirectory(project, "main.ts");
  assert.equal(isWithinDirectory(project, resolved), true);
  assert.equal(relativeTo(project, resolved), "main.ts");
});
