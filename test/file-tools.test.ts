import assert from "node:assert/strict";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createTwoFilesPatch } from "diff";
import { ConfigSchema } from "../src/core/config/schema.js";
import { PermissionEngine } from "../src/core/permission/engine.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { fileTools } from "../src/core/tools/file-tools.js";
import { createLogger } from "../src/util/log.js";
import { tempProject } from "./helpers.js";

function createContext(directory: string, home: string, options: { denyEdit?: boolean; denyRead?: boolean; denyGlob?: boolean; denyGrep?: boolean } = {}) {
  const config = ConfigSchema.parse({
    permission: {
      ...(options.denyEdit ? { edit: "deny" as const } : {}),
      ...(options.denyRead ? { read: "deny" as const } : {}),
      ...(options.denyGlob ? { glob: "deny" as const } : {}),
      ...(options.denyGrep ? { grep: "deny" as const } : {}),
    },
  });
  const store = new SessionStore(":memory:");
  const session = store.createSession({ directory });
  const snapshots = new SnapshotStore(store, join(home, "snapshots"));
  const snapshot = snapshots.create(session.id, directory);
  const context = {
    directory,
    sessionId: session.id,
    config,
    permissions: new PermissionEngine(config, undefined, { autoApprove: true }),
    logger: createLogger("test.file-tools"),
    snapshots,
    snapshot,
  };
  return { context, store, snapshots, sessionId: session.id };
}

function tool(name: string) {
  const found = fileTools.find((entry) => entry.name === name);
  assert.ok(found, "expected tool " + name + " to be registered");
  return found;
}

test("delete: removes a file and snapshot undo/redo restores its lifecycle", async (t) => {
  const project = tempProject({ "remove.txt": "original contents\n" });
  t.after(() => project.cleanup());
  const { context, store, snapshots, sessionId } = createContext(project.directory, project.home);
  t.after(() => store.close());

  const result = await tool("delete").execute({ filePath: "remove.txt" }, context);
  assert.equal(result.isError, undefined);
  assert.equal(existsSync(join(project.directory, "remove.txt")), false);

  snapshots.finalize(context.snapshot!);
  snapshots.undo(sessionId);
  assert.equal(readFileSync(join(project.directory, "remove.txt"), "utf8"), "original contents\n");

  snapshots.redo(sessionId);
  assert.equal(existsSync(join(project.directory, "remove.txt")), false);
});

test("move: renames a file and checkpoint undo/redo restores both paths", async (t) => {
  const project = tempProject({ "before.txt": "move me\n" });
  t.after(() => project.cleanup());
  const { context, store, snapshots, sessionId } = createContext(project.directory, project.home);
  t.after(() => store.close());

  const result = await tool("move").execute({ from: "before.txt", to: "nested/after.txt" }, context);
  assert.equal(result.isError, undefined);
  assert.equal(existsSync(join(project.directory, "before.txt")), false);
  assert.equal(readFileSync(join(project.directory, "nested/after.txt"), "utf8"), "move me\n");

  snapshots.finalize(context.snapshot!);
  snapshots.undo(sessionId);
  assert.equal(readFileSync(join(project.directory, "before.txt"), "utf8"), "move me\n");
  assert.equal(existsSync(join(project.directory, "nested/after.txt")), false);

  snapshots.redo(sessionId);
  assert.equal(existsSync(join(project.directory, "before.txt")), false);
  assert.equal(readFileSync(join(project.directory, "nested/after.txt"), "utf8"), "move me\n");
});

test("move: refuses to overwrite an existing destination", async (t) => {
  const project = tempProject({ "source.txt": "source\n", "target.txt": "keep\n" });
  t.after(() => project.cleanup());
  const { context, store } = createContext(project.directory, project.home);
  t.after(() => store.close());

  await assert.rejects(
    () => tool("move").execute({ from: "source.txt", to: "target.txt" }, context),
    /Destination already exists/,
  );
  assert.equal(readFileSync(join(project.directory, "source.txt"), "utf8"), "source\n");
  assert.equal(readFileSync(join(project.directory, "target.txt"), "utf8"), "keep\n");
});

test("patch: applies a unified diff and checkpoint undo/redo restores content", async (t) => {
  const project = tempProject({ "source.txt": "before\n" });
  t.after(() => project.cleanup());
  const { context, store, snapshots, sessionId } = createContext(project.directory, project.home);
  t.after(() => store.close());
  const patch = createTwoFilesPatch("source.txt", "source.txt", "before\n", "after\n", "before", "after");

  const result = await tool("patch").execute({ filePath: "source.txt", patch }, context);
  assert.equal(result.isError, undefined);
  assert.equal(readFileSync(join(project.directory, "source.txt"), "utf8"), "after\n");

  snapshots.finalize(context.snapshot!);
  snapshots.undo(sessionId);
  assert.equal(readFileSync(join(project.directory, "source.txt"), "utf8"), "before\n");

  snapshots.redo(sessionId);
  assert.equal(readFileSync(join(project.directory, "source.txt"), "utf8"), "after\n");
});

test("delete: refuses symbolic links and leaves their targets untouched", async (t) => {
  if (process.platform === "win32") {
    t.skip("symbolic-link creation requires additional Windows privileges");
    return;
  }
  const project = tempProject({ "target.txt": "do not delete\n" });
  symlinkSync(join(project.directory, "target.txt"), join(project.directory, "alias.txt"));
  t.after(() => project.cleanup());
  const { context, store } = createContext(project.directory, project.home);
  t.after(() => store.close());

  await assert.rejects(() => tool("delete").execute({ filePath: "alias.txt" }, context), /symbolic link/);
  assert.equal(readFileSync(join(project.directory, "target.txt"), "utf8"), "do not delete\n");
});

test("read: obeys an in-project read deny rule", async (t) => {
  const project = tempProject({ "private.txt": "secret\n" });
  t.after(() => project.cleanup());
  const { context, store } = createContext(project.directory, project.home, { denyRead: true });
  t.after(() => store.close());

  const result = await tool("read").execute({ filePath: "private.txt" }, context);
  assert.equal(result.denied, true);
  assert.match(result.output, /Permission denied/);
});

test("glob: obeys its own permission action", async (t) => {
  const project = tempProject({ "src/index.ts": "export {}\n" });
  t.after(() => project.cleanup());
  const { context, store } = createContext(project.directory, project.home, { denyGlob: true });
  t.after(() => store.close());

  const result = await tool("glob").execute({ pattern: "**/*.ts" }, context);
  assert.equal(result.denied, true);
  assert.match(result.output, /Permission denied/);
});

test("grep: obeys its own permission action", async (t) => {
  const project = tempProject({ "src/index.ts": "needle\n" });
  t.after(() => project.cleanup());
  const { context, store } = createContext(project.directory, project.home, { denyGrep: true });
  t.after(() => store.close());

  const result = await tool("grep").execute({ pattern: "needle" }, context);
  assert.equal(result.denied, true);
  assert.match(result.output, /Permission denied/);
});

test("delete: obeys edit deny rules", async (t) => {
  const project = tempProject({ "protected.txt": "keep\n" });
  t.after(() => project.cleanup());
  const { context, store } = createContext(project.directory, project.home, { denyEdit: true });
  t.after(() => store.close());

  const result = await tool("delete").execute({ filePath: "protected.txt" }, context);
  assert.equal(result.denied, true);
  assert.equal(existsSync(join(project.directory, "protected.txt")), true);
});
