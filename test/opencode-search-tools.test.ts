import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Cause, Effect } from "effect";
import * as Tool from "../packages/schema/src/tool.js";
import * as PermissionError from "../packages/core/src/permission/error.js";
import * as FileSearch from "../packages/core/src/filesystem/search.js";
import * as ToolRuntime from "../packages/core/src/tool/runtime.js";
import * as GlobTool from "../packages/core/src/tool/plugin/glob.js";
import * as GrepTool from "../packages/core/src/tool/plugin/grep.js";

const context = {} as Tool.Context;

async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "codeagent-search-tools-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("glob conversion supports recursive, segment, brace and character patterns", () => {
  assert.equal(FileSearch.globToRegExp("**/*.ts").test("index.ts"), true);
  assert.equal(FileSearch.globToRegExp("**/*.ts").test("src/nested/index.ts"), true);
  assert.equal(FileSearch.globToRegExp("src/*.ts").test("src/index.ts"), true);
  assert.equal(FileSearch.globToRegExp("src/*.ts").test("src/nested/index.ts"), false);
  assert.equal(FileSearch.globToRegExp("src/*.{ts,tsx}").test("src/index.tsx"), true);
  assert.equal(FileSearch.globToRegExp("src/file[0-9].ts").test("src/file2.ts"), true);
});

test("glob tool returns sorted project-relative matches and applies its result limit", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "src", "nested"), { recursive: true });
  await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
  await mkdir(join(root, ".hidden"), { recursive: true });
  await writeFile(join(root, "src", "index.ts"), "export {}\n", "utf8");
  await writeFile(join(root, "src", "nested", "test.ts"), "export {}\n", "utf8");
  await writeFile(join(root, "node_modules", "pkg", "index.ts"), "ignored\n", "utf8");
  await writeFile(join(root, ".hidden", "secret.ts"), "hidden\n", "utf8");

  const result = await Effect.runPromise(ToolRuntime.execute(
    GlobTool.make(root),
    { pattern: "**/*.ts", limit: 1 },
    context,
  ));
  assert.deepEqual(result.output.matches, ["src/index.ts"]);
  assert.equal(result.output.count, 2);
  assert.equal(result.output.truncated, true);
});

test("glob tool supports search roots, hidden files and rejects paths outside the workspace", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "src", "nested"), { recursive: true });
  await mkdir(join(root, ".hidden"), { recursive: true });
  await writeFile(join(root, "src", "index.ts"), "ok", "utf8");
  await writeFile(join(root, "src", "nested", "test.ts"), "ok", "utf8");
  await writeFile(join(root, ".hidden", "secret.ts"), "ok", "utf8");

  const scoped = await Effect.runPromise(ToolRuntime.execute(
    GlobTool.make(root),
    { path: "src", pattern: "*.ts" },
    context,
  ));
  assert.deepEqual(scoped.output.matches, ["src/index.ts"]);

  const hidden = await Effect.runPromise(ToolRuntime.execute(
    GlobTool.make(root),
    { pattern: ".hidden/**/*.ts", includeHidden: true },
    context,
  ));
  assert.deepEqual(hidden.output.matches, [".hidden/secret.ts"]);

  const escaped = await Effect.runPromise(Effect.exit(ToolRuntime.execute(
    GlobTool.make(root),
    { path: "../outside", pattern: "**/*" },
    context,
  )));
  assert.equal(escaped._tag, "Failure");
  if (escaped._tag === "Failure") {
    const error = Cause.squash(escaped.cause);
    assert.ok(error instanceof Tool.Error);
    assert.ok(error.error instanceof PermissionError.BlockedError);
  }
});

test("grep tool searches case-insensitively by default and supports regex plus glob filtering", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "src", "nested"), { recursive: true });
  await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
  await writeFile(join(root, "src", "index.ts"), "const Needle = 1\nconst needle = 2\n", "utf8");
  await writeFile(join(root, "src", "nested", "test.ts"), "needle 3\n", "utf8");
  await writeFile(join(root, "README.md"), "Needle in docs\n", "utf8");
  await writeFile(join(root, "node_modules", "pkg", "index.ts"), "needle 4\n", "utf8");

  const insensitive = await Effect.runPromise(ToolRuntime.execute(
    GrepTool.make(root),
    { pattern: "needle" },
    context,
  ));
  assert.equal(insensitive.output.count, 4);
  assert.deepEqual(insensitive.output.matches.map((match) => match.path), [
    "README.md",
    "src/index.ts",
    "src/index.ts",
    "src/nested/test.ts",
  ]);

  const sensitive = await Effect.runPromise(ToolRuntime.execute(
    GrepTool.make(root),
    { pattern: "Needle", caseSensitive: true },
    context,
  ));
  assert.deepEqual(sensitive.output.matches.map((match) => match.path), ["README.md", "src/index.ts"]);

  const regex = await Effect.runPromise(ToolRuntime.execute(
    GrepTool.make(root),
    { pattern: "needle\\s+\\d+", glob: "src/**/*.ts" },
    context,
  ));
  assert.deepEqual(regex.output.matches.map((match) => match.path), ["src/nested/test.ts"]);
});

test("grep tool supports literal patterns, result limits and ignores binary files", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "src"));
  await writeFile(join(root, "src", "one.txt"), "a.b\naXb\n", "utf8");
  await writeFile(join(root, "src", "two.txt"), "a.b\n", "utf8");
  await writeFile(join(root, "src", "binary.bin"), Buffer.from([0, 1, 2]));

  const literal = await Effect.runPromise(ToolRuntime.execute(
    GrepTool.make(root),
    { pattern: "a.b", literal: true, limit: 1 },
    context,
  ));
  assert.equal(literal.output.matches.length, 1);
  assert.equal(literal.output.count, 2);
  assert.equal(literal.output.truncated, true);
  assert.equal(literal.output.matches[0]?.text, "a.b");
});

test("grep tool reports invalid and high-complexity patterns and blocks workspace escape", async (t) => {
  const root = await workspace(t);
  await writeFile(join(root, "source.txt"), "content\n", "utf8");
  const tool = GrepTool.make(root);

  for (const pattern of ["[", "(a+)+$", "(a|aa)+$"]) {
    const result = await Effect.runPromise(Effect.exit(ToolRuntime.execute(tool, { pattern }, context)));
    assert.equal(result._tag, "Failure");
    if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof Tool.Error);
  }

  const escaped = await Effect.runPromise(Effect.exit(ToolRuntime.execute(
    tool,
    { pattern: "secret", path: "../outside" },
    context,
  )));
  assert.equal(escaped._tag, "Failure");
  if (escaped._tag === "Failure") {
    const error = Cause.squash(escaped.cause);
    assert.ok(error instanceof Tool.Error);
    assert.ok(error.error instanceof PermissionError.BlockedError);
  }
});
