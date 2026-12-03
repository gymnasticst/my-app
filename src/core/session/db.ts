import { DatabaseSync, type StatementSync } from "node:sqlite";
import { dirname, resolve } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { appPaths } from "../../util/paths.js";
import { newId } from "../../util/ids.js";
import { CodeAgentError } from "../../util/errors.js";
import type {
  Session,
  SessionListOptions,
  SessionMessage,
  TodoItem,
  GoalState,
  InboxDelivery,
  SessionInboxItem,
} from "./model.js";
import { messageText } from "./model.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("session.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  title TEXT NOT NULL,
  directory TEXT NOT NULL,
  agent TEXT,
  model TEXT,
  summary TEXT,
  todo TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_directory ON sessions(directory, updated_at DESC);
CREATE TABLE IF NOT EXISTS session_goals (session_id TEXT PRIMARY KEY, objective TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  data TEXT NOT NULL,
  seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, seq);
CREATE TABLE IF NOT EXISTS session_inbox (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  delivery TEXT NOT NULL CHECK (delivery IN ('steer', 'queue')),
  enqueued_seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_session_inbox_pending ON session_inbox(session_id, delivery, enqueued_seq);
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  message_id TEXT,
  directory TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'active',
  files TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finalized_at INTEGER,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_snapshots_session ON snapshots(session_id, created_at DESC);
CREATE TABLE IF NOT EXISTS tui_session_tabs (
  directory TEXT PRIMARY KEY,
  open_ids TEXT NOT NULL,
  closed_ids TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

interface SessionRow {
  id: string;
  parent_id: string | null;
  title: string;
  directory: string;
  agent: string | null;
  model: string | null;
  summary: string | null;
  todo: string | null;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: string;
  data: string;
  seq: number;
  created_at: number;
  updated_at: number;
}

export interface SessionTabsState {
  openIds: string[];
  closedIds: string[];
}

interface SessionTabsRow {
  open_ids: string;
  closed_ids: string;
}

interface SessionInboxRow {
  id: string;
  session_id: string;
  payload: string;
  delivery: InboxDelivery;
  enqueued_seq: number;
  created_at: number;
}

export class SessionStore {
  readonly db: DatabaseSync;
  readonly path: string;
  private statements = new Map<string, StatementSync>();
  private closed = false;

  constructor(path?: string) {
    this.path = path ?? appPaths().dbPath;
    if (this.path !== ":memory:") {
      const dir = dirname(resolve(this.path));
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    try {
      this.db = new DatabaseSync(this.path);
    } catch (error) {
      throw new CodeAgentError("SESSION", `Cannot open session database ${this.path}: ${error instanceof Error ? error.message : String(error)}`, {
        hint: "Check that CODEAGENT_HOME/CODEAGENT_DATA_DIR is writable.",
      });
    }
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
    log.debug("database ready", { path: this.path });
  }

  private stmt(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw error;
    }
  }

  createSession(input: {
    directory: string;
    title?: string;
    agent?: string;
    model?: string;
    parentId?: string;
    id?: string;
  }): Session {
    const now = Date.now();
    const session: Session = {
      id: input.id ?? newId("ses"),
      parentId: input.parentId,
      title: input.title?.trim() || "New session",
      directory: input.directory,
      agent: input.agent,
      model: input.model,
      createdAt: now,
      updatedAt: now,
    };
    this.stmt(
      `INSERT INTO sessions (id, parent_id, title, directory, agent, model, summary, todo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    ).run(
      session.id,
      session.parentId ?? null,
      session.title,
      session.directory,
      session.agent ?? null,
      session.model ?? null,
      now,
      now,
    );
    return session;
  }

  getSession(id: string): Session | undefined {
    const row = this.stmt("SELECT * FROM sessions WHERE id = ?").get(id) as SessionRow | undefined;
    return row ? rowToSession(row) : undefined;
  }

  findSessionsBySuffix(suffix: string, directory?: string): Session[] {
    const normalized = suffix.trim();
    if (!normalized) return [];
    const clauses = ["length(id) >= ?", "substr(id, -?) = ?"];
    const params: (string | number)[] = [normalized.length, normalized.length, normalized];
    if (directory) {
      clauses.push("directory = ?");
      params.push(directory);
    }
    const rows = this.stmt(
      `SELECT * FROM sessions WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT 2`,
    ).all(...params) as unknown as SessionRow[];
    return rows.map(rowToSession);
  }

  requireSession(id: string): Session {
    const session = this.getSession(id);
    if (!session) throw new CodeAgentError("SESSION", `Session ${id} not found.`, { hint: "Run `ca sessions list`." });
    return session;
  }

  updateSession(
    id: string,
    patch: Partial<Pick<Session, "title" | "agent" | "model" | "summary" | "todo">>,
  ): Session {
    const session = this.requireSession(id);
    const now = Date.now();
    const title = patch.title !== undefined ? patch.title : session.title;
    const agent = patch.agent !== undefined ? patch.agent : session.agent;
    const model = patch.model !== undefined ? patch.model : session.model;
    const summary = patch.summary !== undefined ? patch.summary : session.summary;
    const todo = patch.todo !== undefined ? patch.todo : session.todo;
    this.stmt(
      `UPDATE sessions SET title = ?, agent = ?, model = ?, summary = ?, todo = ?, updated_at = ? WHERE id = ?`,
    ).run(title, agent ?? null, model ?? null, summary ?? null, todo ? JSON.stringify(todo) : null, now, id);
    return { ...session, title, agent, model, summary, todo, updatedAt: now };
  }

  touchSession(id: string): void {
    this.stmt("UPDATE sessions SET updated_at = ? WHERE id = ?").run(Date.now(), id);
  }

  deleteSession(id: string): boolean {
    const result = this.stmt("DELETE FROM sessions WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  listSessions(options: SessionListOptions = {}): Session[] {
    const limit = Math.min(Math.max(options.limit ?? 30, 1), 500);
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (!options.allDirectories && options.directory) {
      clauses.push("directory = ?");
      params.push(options.directory);
    }
    if (options.search) {
      clauses.push("(title LIKE ? OR summary LIKE ?)");
      params.push(`%${options.search}%`, `%${options.search}%`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(limit);
    const rows = this.stmt(
      `SELECT * FROM sessions ${where} ORDER BY updated_at DESC LIMIT ?`,
    ).all(...params) as unknown as SessionRow[];
    return rows.map(rowToSession);
  }

  getSessionTabs(directory: string): SessionTabsState {
    const row = this.stmt(
      "SELECT open_ids, closed_ids FROM tui_session_tabs WHERE directory = ?",
    ).get(directory) as SessionTabsRow | undefined;
    if (!row) return { openIds: [], closedIds: [] };

    const valid = new Set(
      (this.stmt("SELECT id FROM sessions WHERE directory = ?").all(directory) as Array<{ id: string }>).map((item) => item.id),
    );
    const parse = (value: string): string[] => {
      try {
        const parsed: unknown = JSON.parse(value);
        if (!Array.isArray(parsed)) return [];
        return [...new Set(parsed.filter((item): item is string => typeof item === "string" && valid.has(item)))].slice(-10);
      } catch {
        return [];
      }
    };
    const openIds = parse(row.open_ids);
    const open = new Set(openIds);
    const closedIds = parse(row.closed_ids).filter((id) => !open.has(id));
    return { openIds, closedIds };
  }

  saveSessionTabs(directory: string, state: SessionTabsState): void {
    const valid = new Set(
      (this.stmt("SELECT id FROM sessions WHERE directory = ?").all(directory) as Array<{ id: string }>).map((item) => item.id),
    );
    const normalize = (values: unknown): string[] => {
      if (!Array.isArray(values)) return [];
      return [...new Set(values.filter((item): item is string => typeof item === "string" && valid.has(item)))].slice(-10);
    };
    const openIds = normalize(state.openIds);
    const open = new Set(openIds);
    const closedIds = normalize(state.closedIds).filter((id) => !open.has(id));
    this.stmt(
      `INSERT INTO tui_session_tabs (directory, open_ids, closed_ids, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(directory) DO UPDATE SET
         open_ids = excluded.open_ids,
         closed_ids = excluded.closed_ids,
         updated_at = excluded.updated_at`,
    ).run(directory, JSON.stringify(openIds), JSON.stringify(closedIds), Date.now());
  }

  latestSession(directory: string): Session | undefined {
    const row = this.stmt(
      "SELECT * FROM sessions WHERE directory = ? ORDER BY updated_at DESC LIMIT 1",
    ).get(directory) as SessionRow | undefined;
    return row ? rowToSession(row) : undefined;
  }

  appendMessage(message: SessionMessage): SessionMessage {
    const id = message.id || newId("msg");
    const createdAt = message.createdAt || Date.now();
    return this.transaction(() => {
      const session = this.requireSession(message.sessionId);
      const seqRow = this.stmt(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM messages WHERE session_id = ?",
      ).get(message.sessionId) as { next: number } | undefined;
      const seq = seqRow?.next ?? 1;
      const stored: SessionMessage = { ...message, id, createdAt };
      this.stmt(
        `INSERT INTO messages (id, session_id, role, data, seq, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, message.sessionId, message.role, JSON.stringify(stored), seq, createdAt, Date.now());
      this.stmt("UPDATE sessions SET updated_at = ? WHERE id = ?").run(Date.now(), message.sessionId);
      if (session.title === "New session" && message.role === "user") {
        const title = firstLine(message);
        if (title) this.updateSession(message.sessionId, { title });
      }
      return stored;
    });
  }

  updateMessage(message: SessionMessage): void {
    this.stmt("UPDATE messages SET data = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(message),
      Date.now(),
      message.id,
    );
    this.stmt("UPDATE sessions SET updated_at = ? WHERE id = ?").run(Date.now(), message.sessionId);
  }

  getMessage(id: string): SessionMessage | undefined {
    const row = this.stmt("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow | undefined;
    return row ? rowToMessage(row) : undefined;
  }

  listMessages(sessionId: string): SessionMessage[] {
    const rows = this.stmt(
      "SELECT * FROM messages WHERE session_id = ? ORDER BY seq ASC",
    ).all(sessionId) as unknown as MessageRow[];
    return rows.map(rowToMessage);
  }

  lastAssistantMessage(sessionId: string): SessionMessage | undefined {
    const row = this.stmt(
      "SELECT * FROM messages WHERE session_id = ? AND role = 'assistant' ORDER BY seq DESC LIMIT 1",
    ).get(sessionId) as MessageRow | undefined;
    return row ? rowToMessage(row) : undefined;
  }

  deleteMessage(id: string): void {
    this.stmt("DELETE FROM messages WHERE id = ?").run(id);
  }

  enqueueInbox(input: {
    id: string;
    sessionId: string;
    payload: Record<string, unknown>;
    delivery: InboxDelivery;
  }): SessionInboxItem {
    this.requireSession(input.sessionId);
    return this.transaction(() => {
      const existing = this.stmt("SELECT * FROM session_inbox WHERE id = ?").get(input.id) as SessionInboxRow | undefined;
      if (existing) {
        if (existing.session_id !== input.sessionId || existing.payload !== JSON.stringify(input.payload)) {
          throw new CodeAgentError("SESSION", `Inbox message ID conflict: ${input.id}`);
        }
        return rowToInbox(existing);
      }
      const message = this.getMessage(input.id);
      if (message) {
        if (message.sessionId !== input.sessionId || message.role !== "user") {
          throw new CodeAgentError("SESSION", `Message ID conflict: ${input.id}`);
        }
        return {
          id: message.id,
          sessionId: message.sessionId,
          payload: { text: messageText(message) },
          delivery: input.delivery,
          createdAt: message.createdAt,
        };
      }
      const seqRow = this.stmt(
        "SELECT COALESCE(MAX(enqueued_seq), 0) + 1 AS next FROM session_inbox WHERE session_id = ?",
      ).get(input.sessionId) as { next: number } | undefined;
      const createdAt = Date.now();
      const row: SessionInboxRow = {
        id: input.id,
        session_id: input.sessionId,
        payload: JSON.stringify(input.payload),
        delivery: input.delivery,
        enqueued_seq: seqRow?.next ?? 1,
        created_at: createdAt,
      };
      this.stmt(
        "INSERT INTO session_inbox (id, session_id, payload, delivery, enqueued_seq, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(row.id, row.session_id, row.payload, row.delivery, row.enqueued_seq, row.created_at);
      return rowToInbox(row);
    });
  }

  listInbox(sessionId: string): SessionInboxItem[] {
    this.requireSession(sessionId);
    const rows = this.stmt(
      "SELECT * FROM session_inbox WHERE session_id = ? ORDER BY enqueued_seq ASC",
    ).all(sessionId) as unknown as SessionInboxRow[];
    return rows.map(rowToInbox);
  }

  takeInbox(sessionId: string, delivery: InboxDelivery): SessionInboxItem | undefined {
    return this.transaction(() => {
      const row = this.stmt(
        "SELECT * FROM session_inbox WHERE session_id = ? AND delivery = ? ORDER BY enqueued_seq ASC LIMIT 1",
      ).get(sessionId, delivery) as SessionInboxRow | undefined;
      if (!row) return undefined;
      const deleted = this.stmt("DELETE FROM session_inbox WHERE id = ? AND session_id = ?").run(row.id, sessionId);
      if (Number(deleted.changes) !== 1) return undefined;
      return rowToInbox(row);
    });
  }

  takeNextInbox(sessionId: string): SessionInboxItem | undefined {
    return this.takeInbox(sessionId, "steer") ?? this.takeInbox(sessionId, "queue");
  }

  cancelInbox(sessionId: string, inboxId: string): boolean {
    const result = this.stmt("DELETE FROM session_inbox WHERE id = ? AND session_id = ?").run(inboxId, sessionId);
    return Number(result.changes) > 0;
  }

  updateInboxDelivery(sessionId: string, inboxId: string, delivery: InboxDelivery): boolean {
    const result = this.stmt(
      "UPDATE session_inbox SET delivery = ? WHERE id = ? AND session_id = ? AND delivery != ?",
    ).run(delivery, inboxId, sessionId, delivery);
    return Number(result.changes) > 0;
  }

  getGoal(sessionId: string): GoalState | undefined {
    const row = this.stmt("SELECT objective, status, reason, created_at, updated_at FROM session_goals WHERE session_id = ?")
      .get(sessionId) as { objective: string; status: GoalState["status"]; reason: string | null; created_at: number; updated_at: number } | undefined;
    if (!row) return undefined;
    return { objective: row.objective, status: row.status, reason: row.reason ?? undefined, createdAt: row.created_at, updatedAt: row.updated_at };
  }

  setGoal(sessionId: string, goal: GoalState): GoalState {
    this.requireSession(sessionId);
    const next = { ...goal, updatedAt: Date.now() };
    this.stmt(`INSERT INTO session_goals (session_id, objective, status, reason, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET objective = excluded.objective, status = excluded.status,
        reason = excluded.reason, updated_at = excluded.updated_at`).run(
      sessionId, next.objective, next.status, next.reason ?? null, next.createdAt, next.updatedAt,
    );
    this.touchSession(sessionId);
    return next;
  }

  clearGoal(sessionId: string): boolean {
    const result = this.stmt("DELETE FROM session_goals WHERE session_id = ?").run(sessionId);
    if (Number(result.changes) > 0) this.touchSession(sessionId);
    return Number(result.changes) > 0;
  }

  setTodo(sessionId: string, todo: TodoItem[]): void {
    this.stmt("UPDATE sessions SET todo = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(todo),
      Date.now(),
      sessionId,
    );
  }

  countMessages(sessionId: string): number {
    const row = this.stmt("SELECT COUNT(*) AS count FROM messages WHERE session_id = ?").get(sessionId) as
      | { count: number }
      | undefined;
    return row?.count ?? 0;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.statements.clear();
      this.db.close();
    } catch {
      // already closed
    }
  }
}

function rowToInbox(row: SessionInboxRow): SessionInboxItem {
  try {
    const payload: unknown = JSON.parse(row.payload);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid inbox payload");
    return {
      id: row.id,
      sessionId: row.session_id,
      payload: payload as Record<string, unknown>,
      delivery: row.delivery,
      createdAt: row.created_at,
    };
  } catch (error) {
    throw new CodeAgentError("SESSION", `Corrupted inbox item ${row.id} in session ${row.session_id}`, { cause: error });
  }
}

function rowToSession(row: SessionRow): Session {
  return {
    id: row.id,
    parentId: row.parent_id ?? undefined,
    title: row.title,
    directory: row.directory,
    agent: row.agent ?? undefined,
    model: row.model ?? undefined,
    summary: row.summary ?? undefined,
    todo: row.todo ? (JSON.parse(row.todo) as TodoItem[]) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToMessage(row: MessageRow): SessionMessage {
  try {
    return JSON.parse(row.data) as SessionMessage;
  } catch (error) {
    throw new CodeAgentError("SESSION", `Corrupted message ${row.id} in session ${row.session_id}`, { cause: error });
  }
}

function firstLine(message: SessionMessage): string {
  const text = message.parts
    .map((part) => (part.type === "text" ? part.text : part.type === "file" ? `@${part.path}` : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.length > 72 ? `${text.slice(0, 71)}…` : text;
}
