import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { tempProject } from "./helpers.js";

function createInterruptedRun(project: ReturnType<typeof tempProject>) {
  const database = join(project.home, "recovery.sqlite");
  const snapshotRoot = join(project.home, "snapshots");
  const file = join(project.directory, "notes.txt");
  writeFileSync(file, "before crash\n", "utf8");
  const store = new SessionStore(database);
  const session = store.createSession({ directory: project.directory, title: "interrupted task" });
  const message = {
    id: "msg_interrupted_test",
    sessionId: session.id,
    role: "assistant" as const,
    parts: [],
    createdAt: Date.now(),
  };
  store.appendMessage(message);
  const snapshots = new SnapshotStore(store, snapshotRoot);
  const snapshot = snapshots.create(session.id, project.directory, message.id);
  snapshots.backup(snapshot, file);
  writeFileSync(file, "partial write before crash\n", "utf8");
  store.close();
  return { database, snapshotRoot, file, snapshotId: snapshot.id, sessionId: session.id };
}

test("recovery: detects an unfinished assistant turn after reopening SQLite", (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const fixture = createInterruptedRun(project);

  const store = new SessionStore(fixture.database);
  t.after(() => store.close());
  const snapshots = new SnapshotStore(store, fixture.snapshotRoot);
  const candidates = snapshots.interrupted(fixture.sessionId);

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.snapshot.id, fixture.snapshotId);
  assert.equal(candidates[0]?.message.completedAt, undefined);
  assert.equal(readFileSync(fixture.file, "utf8"), "partial write before crash\n");
});

test("recovery: restores pre-run content and marks the interrupted message", (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const fixture = createInterruptedRun(project);

  const store = new SessionStore(fixture.database);
  t.after(() => store.close());
  const snapshots = new SnapshotStore(store, fixture.snapshotRoot);
  const result = snapshots.recoverInterrupted(fixture.snapshotId);

  assert.equal(readFileSync(fixture.file, "utf8"), "before crash\n");
  assert.deepEqual(result.restored, [fixture.file]);
  assert.equal(result.snapshot.state, "undone");
  assert.ok(result.message.completedAt);
  assert.match(result.message.error ?? "", /rolled back by explicit recovery/);
  assert.equal(snapshots.interrupted(fixture.sessionId).length, 0);
});

test("recovery: refuses missing backups before modifying any project file", (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const fixture = createInterruptedRun(project);
  rmSync(join(fixture.snapshotRoot, fixture.snapshotId, "before", "0"));

  const store = new SessionStore(fixture.database);
  t.after(() => store.close());
  const snapshots = new SnapshotStore(store, fixture.snapshotRoot);

  assert.throws(() => snapshots.recoverInterrupted(fixture.snapshotId), /original backup is missing/);
  assert.equal(readFileSync(fixture.file, "utf8"), "partial write before crash\n");
  assert.equal(snapshots.interrupted(fixture.sessionId).length, 1);
});

test("recovery: refuses a path redirected outside the project after a crash", (t) => {
  if (process.platform === "win32") {
    t.skip("symbolic-link creation requires additional Windows privileges");
    return;
  }
  const project = tempProject();
  t.after(() => project.cleanup());
  const fixture = createInterruptedRun(project);
  const outside = join(project.home, "outside.txt");
  writeFileSync(outside, "keep private\n");
  rmSync(fixture.file);
  symlinkSync(outside, fixture.file);

  const store = new SessionStore(fixture.database);
  t.after(() => store.close());
  const snapshots = new SnapshotStore(store, fixture.snapshotRoot);

  assert.throws(() => snapshots.recoverInterrupted(fixture.snapshotId), /outside the original project|symbolic link/);
  assert.equal(readFileSync(outside, "utf8"), "keep private\n");
  assert.equal(snapshots.interrupted(fixture.sessionId).length, 1);
});
