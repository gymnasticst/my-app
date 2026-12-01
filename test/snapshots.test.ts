import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { tempProject } from "./helpers.js";

test("timeline checkpoint undo and redo restore only the newest applicable snapshot", (t) => {
  const project = tempProject({ "app.txt": "initial\n" });
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const session = store.createSession({ directory: project.directory, title: "timeline test" });
  const snapshots = new SnapshotStore(store, join(project.home, "snapshots"));
  const first = snapshots.create(session.id, project.directory);
  const file = join(project.directory, "app.txt");
  snapshots.backup(first, file);
  writeFileSync(file, "first change\n");
  snapshots.finalize(first);

  const second = snapshots.create(session.id, project.directory);
  snapshots.backup(second, file);
  writeFileSync(file, "second change\n");
  snapshots.finalize(second);

  assert.throws(() => snapshots.undoSnapshot(first.id), /newest active checkpoint/);
  const undoneSecond = snapshots.undoSnapshot(second.id);
  assert.equal(readFileSync(file, "utf8"), "first change\n");
  assert.equal(undoneSecond.snapshot.state, "undone");

  assert.throws(() => snapshots.redoSnapshot(first.id), /newest undone checkpoint/);
  const redoneSecond = snapshots.redoSnapshot(second.id);
  assert.equal(readFileSync(file, "utf8"), "second change\n");
  assert.equal(redoneSecond.snapshot.state, "active");

  const undoneAgain = snapshots.undoSnapshot(second.id);
  assert.equal(readFileSync(file, "utf8"), "first change\n");
  assert.equal(undoneAgain.snapshot.state, "undone");

  const undoneFirst = snapshots.undoSnapshot(first.id);
  assert.equal(readFileSync(file, "utf8"), "initial\n");
  assert.equal(undoneFirst.snapshot.state, "undone");

  const redoneFirst = snapshots.redoSnapshot(first.id);
  assert.equal(readFileSync(file, "utf8"), "first change\n");
  assert.equal(redoneFirst.snapshot.state, "active");
});

test("timeline session cleanup removes snapshot blobs before session deletion", (t) => {
  const project = tempProject({ "app.txt": "before\n" });
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const session = store.createSession({ directory: project.directory });
  const root = join(project.home, "snapshots");
  const snapshots = new SnapshotStore(store, root);
  const snapshot = snapshots.create(session.id, project.directory);
  const snapshotFolder = join(root, snapshot.id);
  assert.equal(existsSync(snapshotFolder), true);

  assert.equal(snapshots.removeSession(session.id), 1);
  assert.equal(existsSync(snapshotFolder), false);
  store.deleteSession(session.id);
  assert.equal(snapshots.list(session.id).length, 0);
});
