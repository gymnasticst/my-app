import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { createSessionDiff } from "../src/server/opencode/session-diff.js";

test("session diff returns OpenCode FileDiff.Info for modified, added and deleted files", () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-diff-"));
  const store = new SessionStore(":memory:");
  try {
    mkdirSync(join(directory, "src"), { recursive: true });
    const modified = join(directory, "src", "modified.ts");
    const deleted = join(directory, "src", "deleted.ts");
    const added = join(directory, "src", "added.ts");
    writeFileSync(modified, "const value = 1;\n");
    writeFileSync(deleted, "export const removed = true;\n");

    const session = store.createSession({ directory, title: "Diff fixture", agent: "build" });
    store.appendMessage({
      id: "diff-user",
      sessionId: session.id,
      role: "user",
      parts: [{ type: "text", text: "Change the files" }],
      createdAt: 1,
    });
    store.appendMessage({
      id: "diff-assistant",
      sessionId: session.id,
      role: "assistant",
      parts: [],
      createdAt: 2,
    });

    const snapshots = new SnapshotStore(store, join(directory, ".snapshots"));
    const snapshot = snapshots.create(session.id, directory, "diff-assistant");
    snapshots.backup(snapshot, modified);
    snapshots.backup(snapshot, deleted);
    snapshots.backup(snapshot, added);
    writeFileSync(modified, "const value = 2;\n");
    unlinkSync(deleted);
    writeFileSync(added, "export const added = true;\n");
    snapshots.finalize(snapshot);

    const result = createSessionDiff({
      session,
      messages: store.listMessages(session.id),
      snapshots,
      from: "diff-user",
    });
    assert.ok("data" in result);
    if (!("data" in result)) return;
    const byFile = new Map(result.data.map((item) => [item.file, item]));
    assert.equal(byFile.get("src/modified.ts")?.status, "modified");
    assert.equal(byFile.get("src/modified.ts")?.additions, 1);
    assert.equal(byFile.get("src/modified.ts")?.deletions, 1);
    assert.match(byFile.get("src/modified.ts")?.patch ?? "", /-const value = 1/);
    assert.match(byFile.get("src/modified.ts")?.patch ?? "", /\+const value = 2/);
    assert.equal(byFile.get("src/added.ts")?.status, "added");
    assert.equal(byFile.get("src/deleted.ts")?.status, "deleted");
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("session diff rejects unknown message IDs and reversed turn ranges", () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-diff-range-"));
  const store = new SessionStore(":memory:");
  try {
    const session = store.createSession({ directory, title: "Diff range fixture", agent: "build" });
    for (const [id, role, createdAt] of [
      ["user-one", "user", 1],
      ["assistant-one", "assistant", 2],
      ["user-two", "user", 3],
      ["assistant-two", "assistant", 4],
    ] as const) {
      store.appendMessage({
        id,
        sessionId: session.id,
        role,
        parts: [],
        createdAt,
      });
    }
    const snapshots = new SnapshotStore(store, join(directory, ".snapshots"));
    const messages = store.listMessages(session.id);
    const missing = createSessionDiff({ session, messages, snapshots, from: "missing" });
    assert.ok("error" in missing);
    if ("error" in missing) assert.equal(missing.error.name, "MessageNotFoundError");

    const reversed = createSessionDiff({ session, messages, snapshots, from: "user-two", to: "user-one" });
    assert.ok("error" in reversed);
    if ("error" in reversed) assert.equal(reversed.error.name, "InvalidRequestError");
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
