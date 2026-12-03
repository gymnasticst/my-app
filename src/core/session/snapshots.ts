import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";
import { appPaths, ensureDir } from "../../util/paths.js";
import { newId } from "../../util/ids.js";
import { CodeAgentError } from "../../util/errors.js";
import type { SessionMessage } from "./model.js";
import type { SessionStore } from "./db.js";
import { isWithinDirectory, resolveInDirectory } from "../tools/path-utils.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("snapshot");

export interface SnapshotFile {
  path: string;
  existed: boolean;
  before?: string;
  after?: string;
}

export interface Snapshot {
  id: string;
  sessionId: string;
  messageId?: string;
  directory: string;
  state: "active" | "undone";
  files: SnapshotFile[];
  createdAt: number;
  finalizedAt?: number;
}

interface SnapshotRow {
  id: string;
  session_id: string;
  message_id: string | null;
  directory: string;
  state: string;
  files: string;
  created_at: number;
  finalized_at: number | null;
}

function rowToSnapshot(row: SnapshotRow): Snapshot {
  return {
    id: row.id,
    sessionId: row.session_id,
    messageId: row.message_id ?? undefined,
    directory: row.directory,
    state: row.state === "undone" ? "undone" : "active",
    files: JSON.parse(row.files) as SnapshotFile[],
    createdAt: row.created_at,
    finalizedAt: row.finalized_at ?? undefined,
  };
}

/**
 * File checkpoints for undo/redo. Every assistant turn creates one snapshot;
 * the original content of each touched file is copied before the first write,
 * and the resulting content is captured when the turn ends.
 */
export class SnapshotStore {
  private readonly store: SessionStore;
  private readonly root: string;

  constructor(store: SessionStore, root = appPaths().snapshotDir) {
    this.store = store;
    this.root = root;
    ensureDir(this.root);
  }

  private snapshotDir(id: string): string {
    return join(this.root, id);
  }

  create(sessionId: string, directory: string, messageId?: string): Snapshot {
    const snapshot: Snapshot = {
      id: newId("snp"),
      sessionId,
      messageId,
      directory,
      state: "active",
      files: [],
      createdAt: Date.now(),
    };
    ensureDir(join(this.snapshotDir(snapshot.id), "before"));
    this.store.db
      .prepare(
        `INSERT INTO snapshots (id, session_id, message_id, directory, state, files, created_at, finalized_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        snapshot.id,
        snapshot.sessionId,
        snapshot.messageId ?? null,
        snapshot.directory,
        snapshot.state,
        JSON.stringify(snapshot.files),
        snapshot.createdAt,
      );
    return snapshot;
  }

  private save(snapshot: Snapshot): void {
    this.store.db
      .prepare("UPDATE snapshots SET state = ?, files = ?, finalized_at = ? WHERE id = ?")
      .run(snapshot.state, JSON.stringify(snapshot.files), snapshot.finalizedAt ?? null, snapshot.id);
  }

  /** Back up a file before it is modified. Safe to call many times per snapshot. */
  backup(snapshot: Snapshot, filePath: string): SnapshotFile {
    const absolute = isAbsolute(filePath) ? filePath : resolve(snapshot.directory, filePath);
    const existing = snapshot.files.find((file) => resolve(snapshot.directory, file.path) === absolute);
    if (existing) return existing;
    const entry: SnapshotFile = { path: absolute, existed: false };
    if (existsSync(absolute)) {
      const index = snapshot.files.length;
      const target = join(this.snapshotDir(snapshot.id), "before", String(index));
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(absolute, target);
      entry.existed = true;
      entry.before = relative(this.snapshotDir(snapshot.id), target);
    }
    snapshot.files.push(entry);
    this.save(snapshot);
    return entry;
  }

  /** Capture the post-edit content of every file in the snapshot. */
  finalize(snapshot: Snapshot): Snapshot {
    const afterDir = join(this.snapshotDir(snapshot.id), "after");
    ensureDir(afterDir);
    snapshot.files.forEach((entry, index) => {
      const absolute = resolve(snapshot.directory, entry.path);
      if (existsSync(absolute) && !entry.after) {
        const target = join(afterDir, String(index));
        copyFileSync(absolute, target);
        entry.after = relative(this.snapshotDir(snapshot.id), target);
      }
    });
    snapshot.finalizedAt = Date.now();
    this.save(snapshot);
    log.debug("snapshot finalized", { id: snapshot.id, files: snapshot.files.length });
    return snapshot;
  }

  /** Drop a checkpoint that changed no files, so it does not shadow undo. */
  discard(snapshot: Snapshot): void {
    this.store.db.prepare("DELETE FROM snapshots WHERE id = ?").run(snapshot.id);
    rmSync(this.snapshotDir(snapshot.id), { recursive: true, force: true });
  }

  lastActive(sessionId: string): Snapshot | undefined {
    const row = this.store.db
      .prepare("SELECT * FROM snapshots WHERE session_id = ? AND state = 'active' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(sessionId) as SnapshotRow | undefined;
    return row ? rowToSnapshot(row) : undefined;
  }

  lastUndone(sessionId: string): Snapshot | undefined {
    const row = this.store.db
      .prepare("SELECT * FROM snapshots WHERE session_id = ? AND state = 'undone' ORDER BY created_at ASC, rowid ASC LIMIT 1")
      .get(sessionId) as SnapshotRow | undefined;
    return row ? rowToSnapshot(row) : undefined;
  }

  get(id: string): Snapshot | undefined {
    const row = this.store.db.prepare("SELECT * FROM snapshots WHERE id = ?").get(id) as SnapshotRow | undefined;
    return row ? rowToSnapshot(row) : undefined;
  }

  /**
   * Find active checkpoints whose assistant message was never completed.
   * They may indicate a process crash, but can also belong to another live
   * CodeAgent process. Callers must warn and require explicit user confirmation.
   */
  interrupted(sessionId?: string): { snapshot: Snapshot; message: SessionMessage }[] {
    const rows = sessionId
      ? (this.store.db
          .prepare("SELECT * FROM snapshots WHERE session_id = ? AND state = 'active' AND message_id IS NOT NULL ORDER BY created_at DESC")
          .all(sessionId) as unknown as SnapshotRow[])
      : (this.store.db
          .prepare("SELECT * FROM snapshots WHERE state = 'active' AND message_id IS NOT NULL ORDER BY created_at DESC")
          .all() as unknown as SnapshotRow[]);
    const output: { snapshot: Snapshot; message: SessionMessage }[] = [];
    for (const row of rows) {
      const snapshot = rowToSnapshot(row);
      const message = snapshot.messageId ? this.store.getMessage(snapshot.messageId) : undefined;
      if (message && message.role === "assistant" && !message.completedAt) {
        output.push({ snapshot, message });
      }
    }
    return output;
  }

  /**
   * Roll back one interrupted turn after explicit confirmation by the caller.
   * Recovery is restricted to paths still resolving inside the original
   * project. Missing backup blobs or changed symlink topology abort recovery
   * before any file is modified.
   */
  recoverInterrupted(snapshotId: string): { snapshot: Snapshot; message: SessionMessage; restored: string[]; removed: string[] } {
    const snapshot = this.get(snapshotId);
    if (!snapshot || snapshot.state !== "active" || !snapshot.messageId) {
      throw new CodeAgentError("SESSION", "Interrupted checkpoint not found or no longer active.");
    }
    const message = this.store.getMessage(snapshot.messageId);
    if (!message || message.role !== "assistant" || message.completedAt) {
      throw new CodeAgentError("SESSION", "This checkpoint is not associated with an unfinished assistant turn.");
    }

    const targets = new Map<string, string>();
    for (const entry of snapshot.files) {
      const requested = isAbsolute(entry.path) ? entry.path : resolve(snapshot.directory, entry.path);
      let actual: string;
      try {
        actual = resolveInDirectory(snapshot.directory, requested);
      } catch (error) {
        throw new CodeAgentError("SESSION", `Cannot safely recover ${entry.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!isWithinDirectory(snapshot.directory, actual)) {
        throw new CodeAgentError("PERMISSION", `Recovery refused for ${entry.path}: the path now resolves outside the original project.`);
      }
      try {
        if (lstatSync(requested).isSymbolicLink()) {
          throw new CodeAgentError("PERMISSION", `Recovery refused for ${entry.path}: the path is now a symbolic link.`);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (entry.existed && (!entry.before || !existsSync(join(this.snapshotDir(snapshot.id), entry.before)))) {
        throw new CodeAgentError("SESSION", `Recovery refused for ${entry.path}: its original backup is missing.`);
      }
      targets.set(entry.path, actual);
    }

    const result = this.restoreFrom(snapshot, "before", (entry) => {
      const target = targets.get(entry.path);
      if (!target) throw new CodeAgentError("SESSION", `Recovery path was not validated: ${entry.path}`);
      return target;
    });
    snapshot.state = "undone";
    this.save(snapshot);

    message.completedAt = Date.now();
    message.error = "Interrupted by process shutdown. File changes were rolled back by explicit recovery.";
    this.store.updateMessage(message);
    log.info("interrupted run recovered", { snapshotId, sessionId: snapshot.sessionId, files: snapshot.files.length });
    return { snapshot, message, ...result };
  }

  list(sessionId: string, limit = 50): Snapshot[] {
    const rows = this.store.db
      .prepare("SELECT * FROM snapshots WHERE session_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(sessionId, limit) as unknown as SnapshotRow[];
    return rows.map(rowToSnapshot);
  }

  private restoreFrom(
    snapshot: Snapshot,
    side: "before" | "after",
    resolveTarget: (entry: SnapshotFile) => string = (entry) => resolve(snapshot.directory, entry.path),
  ): { restored: string[]; removed: string[] } {
    const restored: string[] = [];
    const removed: string[] = [];
    for (const entry of snapshot.files) {
      const absolute = resolveTarget(entry);
      const backup = entry[side];
      if (backup) {
        const source = join(this.snapshotDir(snapshot.id), backup);
        if (existsSync(source)) {
          mkdirSync(dirname(absolute), { recursive: true });
          copyFileSync(source, absolute);
          restored.push(absolute);
          continue;
        }
      }
      if (existsSync(absolute)) {
        rmSync(absolute, { force: true });
        removed.push(absolute);
      }
    }
    return { restored, removed };
  }

  undoSnapshot(id: string): { snapshot: Snapshot; restored: string[]; removed: string[] } {
    const snapshot = this.get(id);
    if (!snapshot || snapshot.state !== "active") {
      throw new CodeAgentError("SESSION", "Checkpoint is not active and cannot be undone.");
    }
    const latest = this.lastActive(snapshot.sessionId);
    if (latest?.id !== snapshot.id) {
      throw new CodeAgentError("SESSION", "Only the newest active checkpoint can be undone. Undo newer changes first.");
    }
    const result = this.restoreFrom(snapshot, "before");
    snapshot.state = "undone";
    this.save(snapshot);
    log.info("snapshot undone from timeline", { id: snapshot.id, files: result.restored.length });
    return { snapshot, ...result };
  }

  redoSnapshot(id: string): { snapshot: Snapshot; restored: string[]; removed: string[] } {
    const snapshot = this.get(id);
    if (!snapshot || snapshot.state !== "undone" || !snapshot.finalizedAt) {
      throw new CodeAgentError("SESSION", "Checkpoint is not ready to be redone.");
    }
    const latest = this.lastUndone(snapshot.sessionId);
    if (latest?.id !== snapshot.id) {
      throw new CodeAgentError("SESSION", "Only the oldest undone checkpoint can be redone. Redo older changes first.");
    }
    const result = this.restoreFrom(snapshot, "after");
    snapshot.state = "active";
    this.save(snapshot);
    log.info("snapshot redone from timeline", { id: snapshot.id, files: result.restored.length });
    return { snapshot, ...result };
  }

  undo(sessionId?: string): { snapshot: Snapshot; restored: string[]; removed: string[] } {
    const snapshot = sessionId ? this.lastActive(sessionId) : this.lastAnyActive();
    if (!snapshot) throw new CodeAgentError("SESSION", "Nothing to undo: no active checkpoint.", { exitCode: 1 });
    const result = this.restoreFrom(snapshot, "before");
    snapshot.state = "undone";
    this.save(snapshot);
    log.info("snapshot undone", { id: snapshot.id, files: result.restored.length });
    return { snapshot, ...result };
  }

  redo(sessionId?: string): { snapshot: Snapshot; restored: string[]; removed: string[] } {
    const snapshot = sessionId ? this.lastUndone(sessionId) : this.lastAnyUndone();
    if (!snapshot) throw new CodeAgentError("SESSION", "Nothing to redo.", { exitCode: 1 });
    if (!snapshot.finalizedAt) {
      throw new CodeAgentError("SESSION", "This checkpoint was not finalized, so it cannot be redone.");
    }
    const result = this.restoreFrom(snapshot, "after");
    snapshot.state = "active";
    this.save(snapshot);
    log.info("snapshot redone", { id: snapshot.id, files: result.restored.length });
    return { snapshot, ...result };
  }

  private lastAnyActive(): Snapshot | undefined {
    const row = this.store.db
      .prepare("SELECT * FROM snapshots WHERE state = 'active' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get() as SnapshotRow | undefined;
    return row ? rowToSnapshot(row) : undefined;
  }

  private lastAnyUndone(): Snapshot | undefined {
    const row = this.store.db
      .prepare("SELECT * FROM snapshots WHERE state = 'undone' ORDER BY created_at ASC, rowid ASC LIMIT 1")
      .get() as SnapshotRow | undefined;
    return row ? rowToSnapshot(row) : undefined;
  }

  /** Snapshot summary for CLI output. */
  describe(snapshot: Snapshot): string {
    const files = snapshot.files.map((file) => relative(snapshot.directory, file.path));
    return `${snapshot.state === "undone" ? "undone" : "active"} ${snapshot.id} (${files.length} file${files.length === 1 ? "" : "s"})`;
  }

  readOriginal(snapshot: Snapshot, filePath: string): string | undefined {
    const entry = snapshot.files.find((file) => resolve(snapshot.directory, file.path) === resolve(snapshot.directory, filePath));
    if (!entry?.before) return undefined;
    const path = join(this.snapshotDir(snapshot.id), entry.before);
    if (!existsSync(path)) return undefined;
    return readFileSync(path, "utf8");
  }

  /** Read one side of a checkpoint for OpenCode-compatible per-turn diffs. */
  readSnapshotFile(snapshot: Snapshot, side: "before" | "after", filePath: string): string | undefined {
    const entry = snapshot.files.find((file) => resolve(snapshot.directory, file.path) === resolve(snapshot.directory, filePath));
    if (!entry) return undefined;
    const backup = entry[side];
    if (backup) {
      const path = join(this.snapshotDir(snapshot.id), backup);
      return existsSync(path) ? readFileSync(path, "utf8") : undefined;
    }
    if (side === "before") return entry.existed ? undefined : "";
    if (snapshot.finalizedAt) return undefined;
    const requested = resolve(snapshot.directory, entry.path);
    try {
      const actual = resolveInDirectory(snapshot.directory, requested);
      if (!isWithinDirectory(snapshot.directory, actual) || !existsSync(actual) || !lstatSync(actual).isFile()) return undefined;
      return readFileSync(actual, "utf8");
    } catch {
      return undefined;
    }
  }

  /** Remove filesystem checkpoint blobs for one session before its SQLite row is deleted. */
  removeSession(sessionId: string): number {
    const snapshots = this.list(sessionId, 5000);
    for (const snapshot of snapshots) {
      rmSync(this.snapshotDir(snapshot.id), { recursive: true, force: true });
    }
    return snapshots.length;
  }

  /** Used by tests and maintenance: drop snapshot data left by deleted sessions. */
  pruneOrphans(knownSessionIds: Set<string>): number {
    const rows = this.store.db.prepare("SELECT id, session_id FROM snapshots").all() as unknown as SnapshotRow[];
    let removed = 0;
    for (const row of rows) {
      if (!knownSessionIds.has(row.session_id)) {
        this.store.db.prepare("DELETE FROM snapshots WHERE id = ?").run(row.id);
        rmSync(this.snapshotDir(row.id), { recursive: true, force: true });
        removed++;
      }
    }
    return removed;
  }
}

export function snapshotFileList(snapshot: Snapshot): string[] {
  return snapshot.files.map((file) => file.path);
}
