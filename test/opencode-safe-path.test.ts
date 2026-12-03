import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as SafePath from "../packages/core/src/filesystem/safe-path.js";

test("workspace path resolution accepts existing files inside the canonical root", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "codeagent-safe-path-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "README.md"), "hello", "utf8");
  const result = await SafePath.resolveReadPath(root, "README.md");
  assert.equal(result.root, root);
  assert.equal(result.relative, "README.md");
  assert.equal(await readFile(result.absolute, "utf8"), "hello");
});

test("workspace path resolution rejects lexical traversal outside the root", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "codeagent-safe-path-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(SafePath.resolveReadPath(root, "../outside.txt"), SafePath.OutsideWorkspaceError);
  await assert.rejects(SafePath.resolveWritePath(root, "../outside.txt"), SafePath.OutsideWorkspaceError);
});

test("workspace reads reject symlinks that resolve outside the root", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "codeagent-safe-path-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "workspace");
  const outside = join(parent, "outside");
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(outside, "secret.txt"), "secret", "utf8");
  await symlink(outside, join(root, "external"));
  await assert.rejects(SafePath.resolveReadPath(root, "external/secret.txt"), SafePath.OutsideWorkspaceError);
});

test("workspace writes create missing parents only below a validated existing ancestor", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "codeagent-safe-path-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = await SafePath.resolveWritePath(root, "nested/deep/file.txt");
  assert.equal(result.relative, join("nested", "deep", "file.txt"));
  assert.equal(result.root, root);
});

test("workspace writes reject symlink parents and existing symlink targets", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "codeagent-safe-path-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "workspace");
  const outside = join(parent, "outside");
  await mkdir(root);
  await mkdir(outside);
  await symlink(outside, join(root, "external"));
  await assert.rejects(SafePath.resolveWritePath(root, "external/new.txt"), SafePath.OutsideWorkspaceError);

  await writeFile(join(root, "real.txt"), "safe", "utf8");
  await symlink(join(root, "real.txt"), join(root, "link.txt"));
  await assert.rejects(SafePath.resolveWritePath(root, "link.txt"), SafePath.SymlinkWriteError);
});
