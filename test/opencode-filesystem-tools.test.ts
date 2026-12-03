import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Cause, Effect } from "effect";
import * as Tool from "../packages/schema/src/tool.js";
import * as PermissionError from "../packages/core/src/permission/error.js";
import * as ToolRuntime from "../packages/core/src/tool/runtime.js";
import * as ReadTool from "../packages/core/src/tool/plugin/read.js";
import * as WriteTool from "../packages/core/src/tool/plugin/write.js";

const context = {} as Tool.Context;

async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "codeagent-tools-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("read tool returns numbered text pages with a continuation offset", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "src"));
  await writeFile(join(root, "src", "example.ts"), "alpha\nbeta\ngamma\ndelta\n", "utf8");

  const result = await Effect.runPromise(ToolRuntime.execute(
    ReadTool.make(root),
    { path: "src/example.ts", offset: 2, limit: 2 },
    context,
  ));

  assert.deepEqual(result.output, {
    type: "text",
    path: join("src", "example.ts"),
    content: "2: beta\n3: gamma",
    offset: 2,
    limit: 2,
    next: 4,
  });
  assert.deepEqual(result.content, [{ type: "text", text: "2: beta\n3: gamma" }]);
});

test("read tool returns sorted directory entries as a bounded page", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "folder"));
  await writeFile(join(root, "z.txt"), "z", "utf8");
  await writeFile(join(root, "a.txt"), "a", "utf8");

  const result = await Effect.runPromise(ToolRuntime.execute(
    ReadTool.make(root),
    { path: ".", limit: 2 },
    context,
  ));

  assert.equal(result.output.type, "directory");
  assert.equal(result.output.content, "1: a.txt\n2: folder/");
  assert.equal(result.output.next, 3);
});

test("read tool rejects invalid pagination, missing files and binary content", async (t) => {
  const root = await workspace(t);
  await writeFile(join(root, "binary.bin"), Buffer.from([0, 1, 2]));
  const tool = ReadTool.make(root);

  const invalid = await Effect.runPromise(Effect.exit(ToolRuntime.execute(tool, { path: ".", offset: 0 }, context)));
  assert.equal(invalid._tag, "Failure");
  if (invalid._tag === "Failure") assert.match(Cause.squash(invalid.cause).message, /offset must be a positive integer/i);

  const missing = await Effect.runPromise(Effect.exit(ToolRuntime.execute(tool, { path: "missing.txt" }, context)));
  assert.equal(missing._tag, "Failure");
  if (missing._tag === "Failure") assert.match(Cause.squash(missing.cause).message, /file not found/i);

  const binary = await Effect.runPromise(Effect.exit(ToolRuntime.execute(tool, { path: "binary.bin" }, context)));
  assert.equal(binary._tag, "Failure");
  if (binary._tag === "Failure") assert.match(Cause.squash(binary.cause).message, /binary file/i);
});

test("read tool blocks lexical and symlink escapes from the workspace", async (t) => {
  const parent = await workspace(t);
  const root = join(parent, "workspace");
  const outside = join(parent, "outside");
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(outside, "secret.txt"), "secret", "utf8");
  await symlink(outside, join(root, "external"));

  for (const path of ["../outside/secret.txt", "external/secret.txt"]) {
    const result = await Effect.runPromise(Effect.exit(ToolRuntime.execute(ReadTool.make(root), { path }, context)));
    assert.equal(result._tag, "Failure");
    if (result._tag === "Failure") {
      const error = Cause.squash(result.cause);
      assert.ok(error instanceof Tool.Error);
      assert.ok(error.error instanceof PermissionError.BlockedError);
      assert.equal(error.error.permission, "external_directory");
    }
  }
});

test("write tool atomically creates nested files and overwrites existing files", async (t) => {
  const root = await workspace(t);
  const tool = WriteTool.make(root);

  const created = await Effect.runPromise(ToolRuntime.execute(tool, {
    path: "nested/deep/file.txt",
    content: "first",
  }, context));
  assert.equal(created.output, "Created file successfully: nested/deep/file.txt");
  assert.equal(await readFile(join(root, "nested", "deep", "file.txt"), "utf8"), "first");
  assert.equal((await stat(join(root, "nested", "deep", "file.txt"))).mode & 0o777, 0o600);

  const overwritten = await Effect.runPromise(ToolRuntime.execute(tool, {
    path: "nested/deep/file.txt",
    content: "second",
  }, context));
  assert.equal(overwritten.output, "Wrote file successfully: nested/deep/file.txt");
  assert.equal(await readFile(join(root, "nested", "deep", "file.txt"), "utf8"), "second");
});

test("write tool blocks traversal, symlink parents and symlink targets", async (t) => {
  const parent = await workspace(t);
  const root = join(parent, "workspace");
  const outside = join(parent, "outside");
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(outside, "secret.txt"), "secret", "utf8");
  await symlink(outside, join(root, "external"));
  await writeFile(join(root, "real.txt"), "safe", "utf8");
  await symlink(join(root, "real.txt"), join(root, "link.txt"));

  const tool = WriteTool.make(root);
  for (const path of ["../outside/secret.txt", "external/new.txt", "link.txt"]) {
    const result = await Effect.runPromise(Effect.exit(ToolRuntime.execute(tool, { path, content: "bad" }, context)));
    assert.equal(result._tag, "Failure");
    if (result._tag === "Failure") {
      const error = Cause.squash(result.cause);
      assert.ok(error instanceof Tool.Error);
      assert.ok(error.error instanceof PermissionError.BlockedError);
    }
  }
  assert.equal(await readFile(join(outside, "secret.txt"), "utf8"), "secret");
  assert.equal(await readFile(join(root, "real.txt"), "utf8"), "safe");
});
