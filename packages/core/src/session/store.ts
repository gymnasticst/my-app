/**
 * Adapted from OpenCode packages/core/src/session/store.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 *
 * CodeAgent keeps the OpenCode Session.Info and Message.Info contracts and
 * stores session aggregates in Node SQLite. Session projection changes and
 * versioned durable events share one SQLite transaction; Bus notification is
 * post-commit and resolves the already-persisted event instead of duplicating it.
 *
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { DatabaseSync } from "node:sqlite";
import { Context, DateTime, Effect, Layer, Schema } from "effect";
import { Event } from "../../../schema/src/event.js";
import { DurableEventManifest } from "../../../schema/src/durable-event-manifest.js";
import { Session } from "../../../schema/src/session.js";
import { SessionEvent } from "../../../schema/src/session-event.js";
import { Location } from "../../../schema/src/location.js";
import { SessionInbox } from "../../../schema/src/session-inbox.js";
import { SessionError } from "../../../schema/src/session-error.js";
import { plan as planInbox, toPromotion, type Boundary as InboxBoundary, type Promotable } from "./inbox.js";
import { SessionMessage } from "../../../schema/src/session-message.js";
import * as Bus from "../bus.js";

export interface ListOptions {
  readonly projectID?: Session.Info["projectID"];
  readonly directory?: Session.Info["location"]["directory"];
  readonly subpath?: Session.Info["subpath"];
  readonly search?: string;
  readonly parentID?: Session.ID | null;
  readonly archived?: boolean;
  readonly order?: "asc" | "desc";
  readonly anchor?: Session.ListAnchor;
  readonly limit?: number;
}

export interface MessagesInput {
  readonly sessionID: Session.ID;
  readonly limit?: number;
  readonly order?: "asc" | "desc";
  readonly type?: SessionMessage.Info["type"];
  readonly cursor?: {
    readonly id: SessionMessage.ID;
    readonly direction: "previous" | "next";
  };
}

export interface ExecutionClaim {
  readonly sessionID: Session.ID;
  readonly generation: number;
  readonly claimedAt: number;
}
export interface StoredEvent {
  readonly id: string;
  readonly aggregateID: string;
  readonly aggregateVersion: number;
  readonly type: string;
  readonly created: number;
  readonly data: unknown;
}

export interface Interface {
  readonly create: (input: Session.Info) => Effect.Effect<Session.Info>;
  readonly get: (id: Session.ID) => Effect.Effect<Session.Info | undefined>;
  readonly list: (options?: ListOptions) => Effect.Effect<Session.Info[]>;
  readonly rename: (id: Session.ID, title: string) => Effect.Effect<Session.Info | undefined>;
  readonly move: (id: Session.ID, input: SessionInbox.MovePayload) => Effect.Effect<Session.Info | undefined>;
  readonly startExecution: (sessionID: Session.ID) => Effect.Effect<Session.Info | undefined>;
  readonly succeedExecution: (sessionID: Session.ID) => Effect.Effect<Session.Info | undefined>;
  readonly failExecution: (sessionID: Session.ID, error: SessionError.Error) => Effect.Effect<Session.Info | undefined>;
  readonly interruptExecution: (sessionID: Session.ID, reason: "user" | "shutdown" | "superseded" | "inactivity") => Effect.Effect<Session.Info | undefined>;
  readonly listExecutionClaims: () => Effect.Effect<ExecutionClaim[]>;
  readonly delete: (id: Session.ID) => Effect.Effect<boolean>;
  readonly admitInbox: (sessionID: Session.ID, id: SessionMessage.ID, item: SessionInbox.Item) => Effect.Effect<SessionInbox.Info>;
  readonly listInbox: (sessionID: Session.ID) => Effect.Effect<SessionInbox.Info[]>;
  readonly cancelInbox: (sessionID: Session.ID, id: SessionMessage.ID) => Effect.Effect<boolean>;
  readonly completeInboxControl: (sessionID: Session.ID, id: SessionMessage.ID) => Effect.Effect<boolean>;
  readonly setInboxDelivery: (sessionID: Session.ID, id: SessionMessage.ID, delivery: SessionInbox.Delivery) => Effect.Effect<boolean>;
  readonly rebuildInbox: (sessionID: Session.ID) => Effect.Effect<SessionInbox.Info[]>;
  readonly inboxBoundary: (sessionID: Session.ID, reach: Promotable | "control") => Effect.Effect<InboxBoundary>;
  readonly promoteInbox: (sessionID: Session.ID, scope: Promotable) => Effect.Effect<number | undefined>;
  readonly appendMessage: (
    sessionID: Session.ID,
    message: SessionMessage.Info,
  ) => Effect.Effect<SessionMessage.Info>;
  readonly messages: (input: MessagesInput) => Effect.Effect<SessionMessage.Info[]>;
  readonly events: (sessionID: Session.ID) => Effect.Effect<StoredEvent[]>;
  readonly recordEvent: <D extends Event.Definition>(
    definition: D,
    data: Event.Data<D> & { readonly sessionID: Session.ID },
  ) => Effect.Effect<StoredEvent>;
  readonly rebuild: (sessionID: Session.ID) => Effect.Effect<Session.Info | undefined>;
  readonly close: () => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/SessionStore") {}

export interface Options {
  readonly path?: string;
}

const schema = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_project_updated ON sessions(project_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS session_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  payload TEXT NOT NULL,
  UNIQUE(session_id, sequence)
);
CREATE INDEX IF NOT EXISTS session_messages_order ON session_messages(session_id, sequence);
CREATE TABLE IF NOT EXISTS session_inbox (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  delivery TEXT NOT NULL CHECK (delivery IN ('steer', 'queue')),
  enqueued_seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS session_inbox_pending ON session_inbox(session_id, delivery, enqueued_seq);
CREATE TABLE IF NOT EXISTS session_execution_claims (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  claimed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS session_execution_claims_claimed ON session_execution_claims(claimed_at);
CREATE TABLE IF NOT EXISTS event_log_sequences (
  aggregate_id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL CHECK (seq >= 0)
);
CREATE TABLE IF NOT EXISTS event_log (
  id TEXT PRIMARY KEY,
  aggregate_id TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 0),
  type TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  created INTEGER NOT NULL,
  payload TEXT NOT NULL,
  location TEXT,
  metadata TEXT,
  UNIQUE (aggregate_id, seq)
);
CREATE INDEX IF NOT EXISTS event_log_aggregate_sequence ON event_log(aggregate_id, seq);
`;

const decodeSession = Schema.decodeUnknownSync(Session.Info);
const decodeMessage = Schema.decodeUnknownSync(SessionMessage.Info);
const decodeInboxItem = Schema.decodeUnknownSync(SessionInbox.Item);
const decodeInboxInfo = Schema.decodeUnknownSync(SessionInbox.Info);

function encodeSessionForStorage(session: Session.Info) {
  const time = session.time;
  return {
    ...session,
    time: {
      created: DateTime.toEpochMillis(time.created),
      updated: DateTime.toEpochMillis(time.updated),
      ...(time.busy ? { busy: DateTime.toEpochMillis(time.busy) } : {}),
      ...(time.idle ? { idle: DateTime.toEpochMillis(time.idle) } : {}),
      ...(time.viewed ? { viewed: DateTime.toEpochMillis(time.viewed) } : {}),
      ...(time.archived ? { archived: DateTime.toEpochMillis(time.archived) } : {}),
    },
  };
}

function decodeSessionFromStorage(value: unknown): Session.Info {
  return decodeSession(value);
}

function encodeMessageForStorage(message: SessionMessage.Info) {
  return { ...message, time: { created: DateTime.toEpochMillis(message.time.created) } };
}

function decodeMessageFromStorage(value: unknown): SessionMessage.Info {
  return decodeMessage(value);
}


function slug(value: string | undefined): string {
  return (value ?? "new session")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64) || "new-session";
}

function readEvents(db: DatabaseSync, sessionID: Session.ID): StoredEvent[] {
  return db.prepare(
    "SELECT id, aggregate_id, seq, type, created, payload FROM event_log WHERE aggregate_id = ? ORDER BY seq ASC",
  ).all(sessionID).map((row) => {
    const value = row as {
      id: string;
      aggregate_id: string;
      seq: number;
      type: string;
      created: number;
      payload: string;
    };
    return {
      id: value.id,
      aggregateID: value.aggregate_id,
      aggregateVersion: value.seq + 1,
      type: value.type,
      created: value.created,
      data: JSON.parse(value.payload) as unknown,
    };
  });
}

export const layer = (options: Options = {}) =>
  Layer.provide(
    Layer.effect(
      Service,
      Effect.gen(function* () {
        const bus = yield* Bus.Service;
        const db = yield* Effect.sync(() => {
          const database = new DatabaseSync(options.path ?? ":memory:");
          database.exec(schema);
          const legacy = database.prepare(
            "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'session_events'",
          ).get();
          if (legacy) {
            const rows = database.prepare(
              "SELECT id, aggregate_id, aggregate_version, type, created, payload FROM session_events ORDER BY aggregate_id, aggregate_version",
            ).all() as Array<{
              id: string; aggregate_id: string; aggregate_version: number;
              type: string; created: number; payload: string;
            }>;
            const definitions = [...DurableEventManifest.Durable.values()];
            database.exec("BEGIN IMMEDIATE");
            try {
              for (const row of rows) {
                const definition = definitions
                  .filter((candidate) => candidate.type === row.type)
                  .sort((left, right) => right.durable.version - left.durable.version)[0];
                if (!definition) throw new Error(`Cannot migrate unregistered session event: ${row.type}`);
                const decoded = Schema.decodeUnknownSync(definition.data)(JSON.parse(row.payload));
                const encoded = Schema.encodeUnknownSync(definition.data)(decoded);
                const sessionRow = database.prepare("SELECT payload FROM sessions WHERE id = ?").get(row.aggregate_id) as { payload: string } | undefined;
                const session = sessionRow ? decodeSessionFromStorage(JSON.parse(sessionRow.payload)) : undefined;
                const location = session?.location
                  ? Schema.decodeUnknownSync(Location.Ref)({
                      directory: session.location.directory,
                      ...(session.location.workspaceID ? { workspaceID: session.location.workspaceID } : {}),
                    })
                  : undefined;
                const seq = Math.max(0, row.aggregate_version - 1);
                database.prepare(
                  "INSERT OR IGNORE INTO event_log (id, aggregate_id, seq, type, version, created, payload, location, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                ).run(
                  row.id, row.aggregate_id, seq, row.type, definition.durable.version, row.created, JSON.stringify(encoded),
                  location ? JSON.stringify(Schema.encodeUnknownSync(Location.Ref)(location)) : null,
                  null,
                );
                database.prepare(
                  "INSERT INTO event_log_sequences (aggregate_id, seq) VALUES (?, ?) ON CONFLICT(aggregate_id) DO UPDATE SET seq = MAX(event_log_sequences.seq, excluded.seq)",
                ).run(row.aggregate_id, seq);
              }
              database.exec("DROP TABLE session_events");
              database.exec("COMMIT");
            } catch (cause) {
              try { database.exec("ROLLBACK"); } catch { /* preserve migration error */ }
              database.close();
              throw cause;
            }
          }
          return database;
        });
        let closed = false;
        const close = () => Effect.sync(() => {
          if (closed) return;
          closed = true;
          db.close();
        });

        const transaction = <A>(run: () => A): A => {
          db.exec("BEGIN IMMEDIATE");
          try {
            const result = run();
            db.exec("COMMIT");
            return result;
          } catch (error) {
            try {
              db.exec("ROLLBACK");
            } catch {
              // Preserve the original transaction failure.
            }
            throw error;
          }
        };

        const persistEvent = (input: {
          readonly aggregateID: Session.ID;
          readonly type: string;
          readonly data: unknown;
        }) => {
          const definition = [...DurableEventManifest.Durable.values()]
            .filter((candidate) => candidate.type === input.type)
            .sort((left, right) => right.durable.version - left.durable.version)[0];
          if (!definition) throw new Error(`Session event is not registered as durable: ${input.type}`);
          const data = Schema.decodeUnknownSync(definition.data)(input.data);
          const encoded = Schema.encodeUnknownSync(definition.data)(data);
          const id = Event.ID.create();
          const created = Date.now();
          const sessionRow = db.prepare("SELECT payload FROM sessions WHERE id = ?").get(input.aggregateID) as { payload: string } | undefined;
          const session = sessionRow ? decodeSessionFromStorage(JSON.parse(sessionRow.payload)) : undefined;
          const location = session?.location
            ? Schema.decodeUnknownSync(Location.Ref)({
                directory: session.location.directory,
                ...(session.location.workspaceID ? { workspaceID: session.location.workspaceID } : {}),
              })
            : undefined;
          const current = db.prepare(
            "SELECT seq FROM event_log_sequences WHERE aggregate_id = ?",
          ).get(input.aggregateID) as { seq: number } | undefined;
          const seq = (current?.seq ?? -1) + 1;
          db.prepare(
            "INSERT INTO event_log (id, aggregate_id, seq, type, version, created, payload, location, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          ).run(
            id, input.aggregateID, seq, input.type, definition.durable.version, created, JSON.stringify(encoded),
            location ? JSON.stringify(Schema.encodeUnknownSync(Location.Ref)(location)) : null,
            null,
          );
          db.prepare(
            "INSERT INTO event_log_sequences (aggregate_id, seq) VALUES (?, ?) ON CONFLICT(aggregate_id) DO UPDATE SET seq = excluded.seq",
          ).run(input.aggregateID, seq);
          return { id, aggregateID: input.aggregateID, aggregateVersion: seq + 1, type: input.type, created, data };
        };

        const publishOptions = (event: StoredEvent) => ({
          id: event.id as Event.ID,
          ...(options.path ? { persisted: true } : {}),
        });

        const recordEvent = <D extends Event.Definition>(
          definition: D,
          input: Event.Data<D> & { readonly sessionID: Session.ID },
        ) =>
          Effect.gen(function* () {
            const data = Schema.decodeUnknownSync(definition.data)(input) as Event.Data<D>;
            const sessionID = (data as { sessionID: Session.ID }).sessionID;
            const event = transaction(() =>
              persistEvent({ aggregateID: sessionID, type: definition.type, data }),
            );
            yield* bus.publish(definition, data, publishOptions(event));
            return event;
          });

        const create: Interface["create"] = (input) =>
          Effect.gen(function* () {
            const session = input;
            const eventData = {
              sessionID: session.id,
              projectID: session.projectID,
              location: session.location,
              slug: slug(session.title),
              ...(session.title ? { title: session.title } : {}),
              ...(session.agent ? { agent: session.agent } : {}),
              ...(session.model ? { model: session.model } : {}),
              ...(session.parentID ? { parentID: session.parentID } : {}),
              ...(session.subpath ? { subpath: session.subpath } : {}),
              ...(session.metadata ? { metadata: session.metadata } : {}),
              ...(session.permissions ? { permissions: session.permissions } : {}),
              version: "0.16.0",
            };
            const event = transaction(() => {
              db.prepare(
                "INSERT INTO sessions (id, project_id, created_at, updated_at, payload) VALUES (?, ?, ?, ?, ?)",
              ).run(session.id, session.projectID, DateTime.toEpochMillis(session.time.created), DateTime.toEpochMillis(session.time.updated), JSON.stringify(encodeSessionForStorage(session)));
              return persistEvent({ aggregateID: session.id, type: SessionEvent.Created.type, data: eventData });
            });
            yield* bus.publish(SessionEvent.Created, eventData, publishOptions(event));
            return session;
          });

        const get: Interface["get"] = (id) =>
          Effect.sync(() => {
            const row = db.prepare("SELECT payload FROM sessions WHERE id = ?").get(id) as { payload: string } | undefined;
            return row ? decodeSessionFromStorage(JSON.parse(row.payload)) : undefined;
          });

        const list: Interface["list"] = (input = {}) =>
          Effect.sync(() => {
            const rows = input.projectID
              ? db.prepare("SELECT payload FROM sessions WHERE project_id = ?").all(input.projectID)
              : db.prepare("SELECT payload FROM sessions").all();
            const matches = rows
              .map((row) => decodeSession(JSON.parse((row as { payload: string }).payload)))
              .filter((session) => {
                if (input.directory !== undefined && session.location.directory !== input.directory) return false;
                if (input.subpath !== undefined && session.subpath !== input.subpath) return false;
                if (input.search && !(session.title ?? "").toLocaleLowerCase().includes(input.search.toLocaleLowerCase())) return false;
                if (input.parentID !== undefined && (session.parentID ?? null) !== input.parentID) return false;
                if (input.archived !== undefined && (session.time.archived !== undefined) !== input.archived) return false;
                return true;
              });
            const direction = input.anchor?.direction ?? "next";
            const requestedOrder = input.order ?? "desc";
            const order = direction === "previous"
              ? requestedOrder === "asc" ? "desc" : "asc"
              : requestedOrder;
            matches.sort((left, right) => {
              const time = DateTime.toEpochMillis(left.time.updated) - DateTime.toEpochMillis(right.time.updated);
              const comparison = time || left.id.localeCompare(right.id);
              return order === "asc" ? comparison : -comparison;
            });
            const anchored = input.anchor
              ? matches.filter((session) => {
                  const time = DateTime.toEpochMillis(session.time.updated);
                  const comparison = time - input.anchor!.time || session.id.localeCompare(input.anchor!.id);
                  return order === "asc" ? comparison > 0 : comparison < 0;
                })
              : matches;
            const limit = input.limit === undefined ? undefined : Math.max(1, Math.min(500, Math.floor(input.limit)));
            const page = limit === undefined ? anchored : anchored.slice(0, limit);
            return direction === "previous" ? page.reverse() : page;
          });

        const rename: Interface["rename"] = (id, title) =>
          Effect.gen(function* () {
            const session = yield* get(id);
            if (!session) return undefined;
            if (session.title === title) return session;
            const updated = {
              ...session,
              title,
              time: { ...session.time, updated: DateTime.makeUnsafe(Date.now()) },
            };
            const eventData = { sessionID: id, title };
            const event = transaction(() => {
              db.prepare("UPDATE sessions SET updated_at = ?, payload = ? WHERE id = ?")
                .run(DateTime.toEpochMillis(updated.time.updated), JSON.stringify(encodeSessionForStorage(updated)), id);
              return persistEvent({ aggregateID: id, type: SessionEvent.Renamed.type, data: eventData });
            });
            yield* bus.publish(SessionEvent.Renamed, eventData, publishOptions(event));
            return updated;
          });

        const move: Interface["move"] = (id, input) =>
          Effect.gen(function* () {
            const session = yield* get(id);
            if (!session) return undefined;
            const updated = {
              ...session,
              location: input.location,
              projectID: input.projectID,
              subpath: input.subpath,
              time: { ...session.time, updated: DateTime.makeUnsafe(Date.now()) },
            };
            const eventData = { sessionID: id, ...input };
            const event = transaction(() => {
              db.prepare("UPDATE sessions SET project_id = ?, updated_at = ?, payload = ? WHERE id = ?")
                .run(updated.projectID, DateTime.toEpochMillis(updated.time.updated), JSON.stringify(encodeSessionForStorage(updated)), id);
              return persistEvent({ aggregateID: id, type: SessionEvent.Moved.type, data: eventData });
            });
            yield* bus.publish(SessionEvent.Moved, eventData, publishOptions(event));
            return updated;
          });
        const startExecution: Interface["startExecution"] = (sessionID) =>
          Effect.gen(function* () {
            const result = transaction<
              | { readonly kind: "missing" }
              | { readonly kind: "existing"; readonly session: Session.Info }
              | { readonly kind: "started"; readonly session: Session.Info; readonly event: StoredEvent }
            >(() => {
              const row = db.prepare("SELECT payload FROM sessions WHERE id = ?").get(sessionID) as { payload: string } | undefined;
              if (!row) return { kind: "missing" };
              const session = decodeSessionFromStorage(JSON.parse(row.payload));
              const claim = db.prepare(
                "SELECT generation FROM session_execution_claims WHERE session_id = ?",
              ).get(sessionID) as { generation: number } | undefined;
              if (session.time.busy) {
                if (!claim) {
                  db.prepare("INSERT INTO session_execution_claims (session_id, generation, claimed_at) VALUES (?, ?, ?)")
                    .run(sessionID, 1, Date.now());
                }
                return { kind: "existing", session };
              }
              const now = DateTime.makeUnsafe(Date.now());
              const { outcome: previousOutcome, ...base } = session;
              void previousOutcome;
              const updated = { ...base, time: { ...session.time, busy: now, updated: now } };
              const generation = (claim?.generation ?? 0) + 1;
              db.prepare(
                "INSERT INTO session_execution_claims (session_id, generation, claimed_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET generation = excluded.generation, claimed_at = excluded.claimed_at",
              ).run(sessionID, generation, DateTime.toEpochMillis(now));
              db.prepare("UPDATE sessions SET updated_at = ?, payload = ? WHERE id = ?")
                .run(DateTime.toEpochMillis(now), JSON.stringify(encodeSessionForStorage(updated)), sessionID);
              const event = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.Execution.Started.type,
                data: { sessionID },
              });
              return { kind: "started", session: updated, event };
            });
            if (result.kind === "missing") return undefined;
            if (result.kind === "existing") return result.session;
            yield* bus.publish(SessionEvent.Execution.Started, { sessionID }, publishOptions(result.event));
            return result.session;
          });

        const succeedExecution: Interface["succeedExecution"] = (sessionID) =>
          Effect.gen(function* () {
            const result = transaction(() => {
              const row = db.prepare("SELECT payload FROM sessions WHERE id = ?").get(sessionID) as { payload: string } | undefined;
              if (!row) return { kind: "missing" as const };
              const session = decodeSessionFromStorage(JSON.parse(row.payload));
              if (!session.time.busy) return { kind: "existing" as const, session };
              const now = DateTime.makeUnsafe(Date.now());
              const { busy: previousBusy, ...time } = session.time;
              void previousBusy;
              const updated = { ...session, outcome: "succeeded" as const, time: { ...time, idle: now, updated: now } };
              db.prepare("UPDATE sessions SET updated_at = ?, payload = ? WHERE id = ?")
                .run(DateTime.toEpochMillis(now), JSON.stringify(encodeSessionForStorage(updated)), sessionID);
              const event = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.Execution.Succeeded.type,
                data: { sessionID },
              });
              db.prepare("DELETE FROM session_execution_claims WHERE session_id = ?").run(sessionID);
              return { kind: "settled" as const, session: updated, event };
            });
            if (result.kind === "missing") return undefined;
            if (result.kind === "existing") return result.session;
            yield* bus.publish(SessionEvent.Execution.Succeeded, { sessionID }, publishOptions(result.event));
            return result.session;
          });

        const failExecution: Interface["failExecution"] = (sessionID, error) =>
          Effect.gen(function* () {
            const normalized = Schema.decodeUnknownSync(SessionError.Error)(error);
            const result = transaction(() => {
              const row = db.prepare("SELECT payload FROM sessions WHERE id = ?").get(sessionID) as { payload: string } | undefined;
              if (!row) return { kind: "missing" as const };
              const session = decodeSessionFromStorage(JSON.parse(row.payload));
              if (!session.time.busy) return { kind: "existing" as const, session };
              const now = DateTime.makeUnsafe(Date.now());
              const { busy: previousBusy, ...time } = session.time;
              void previousBusy;
              const updated = { ...session, outcome: "failed" as const, time: { ...time, idle: now, updated: now } };
              const eventData = { sessionID, error: normalized };
              db.prepare("UPDATE sessions SET updated_at = ?, payload = ? WHERE id = ?")
                .run(DateTime.toEpochMillis(now), JSON.stringify(encodeSessionForStorage(updated)), sessionID);
              const event = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.Execution.Failed.type,
                data: eventData,
              });
              db.prepare("DELETE FROM session_execution_claims WHERE session_id = ?").run(sessionID);
              return { kind: "settled" as const, session: updated, event };
            });
            if (result.kind === "missing") return undefined;
            if (result.kind === "existing") return result.session;
            yield* bus.publish(SessionEvent.Execution.Failed, { sessionID, error: normalized }, publishOptions(result.event));
            return result.session;
          });

        const interruptExecution: Interface["interruptExecution"] = (sessionID, reason) =>
          Effect.gen(function* () {
            const result = transaction(() => {
              const row = db.prepare("SELECT payload FROM sessions WHERE id = ?").get(sessionID) as { payload: string } | undefined;
              if (!row) return { kind: "missing" as const };
              const session = decodeSessionFromStorage(JSON.parse(row.payload));
              if (!session.time.busy) return { kind: "existing" as const, session };
              const now = DateTime.makeUnsafe(Date.now());
              const { busy: previousBusy, ...time } = session.time;
              void previousBusy;
              const updated = { ...session, outcome: "interrupted" as const, time: { ...time, idle: now, updated: now } };
              const eventData = { sessionID, reason };
              db.prepare("UPDATE sessions SET updated_at = ?, payload = ? WHERE id = ?")
                .run(DateTime.toEpochMillis(now), JSON.stringify(encodeSessionForStorage(updated)), sessionID);
              const event = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.Execution.Interrupted.type,
                data: eventData,
              });
              if (reason !== "shutdown") {
                db.prepare("DELETE FROM session_execution_claims WHERE session_id = ?").run(sessionID);
              }
              return { kind: "settled" as const, session: updated, event };
            });
            if (result.kind === "missing") return undefined;
            if (result.kind === "existing") return result.session;
            yield* bus.publish(SessionEvent.Execution.Interrupted, { sessionID, reason }, publishOptions(result.event));
            return result.session;
          });

        const listExecutionClaims: Interface["listExecutionClaims"] = () =>
          Effect.sync(() =>
            (db.prepare("SELECT session_id, generation, claimed_at FROM session_execution_claims ORDER BY claimed_at ASC").all() as {
              session_id: string;
              generation: number;
              claimed_at: number;
            }[]).map((row) => ({
              sessionID: row.session_id as Session.ID,
              generation: row.generation,
              claimedAt: row.claimed_at,
            })),
          );

        const remove: Interface["delete"] = (sessionID) =>
          Effect.gen(function* () {
            const event = transaction(() => {
              const exists = db.prepare("SELECT 1 AS found FROM sessions WHERE id = ?").get(sessionID);
              if (!exists) return undefined;
              const persisted = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.Deleted.type,
                data: { sessionID },
              });
              db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionID);
              return persisted;
            });
            if (!event) return false;
            yield* bus.publish(SessionEvent.Deleted, { sessionID }, publishOptions(event));
            return true;
          });

        const admitInbox: Interface["admitInbox"] = (sessionID, id, input) =>
          Effect.gen(function* () {
            const item = decodeInboxItem(input);
            const result = transaction<
              | { readonly kind: "existing"; readonly info: SessionInbox.Info }
              | { readonly kind: "created"; readonly event: StoredEvent; readonly info: SessionInbox.Info }
>(() => {
              const session = db.prepare("SELECT 1 AS found FROM sessions WHERE id = ?").get(sessionID);
              if (!session) throw new Error(`Session not found: ${sessionID}`);
              const existing = db.prepare(
                "SELECT id, session_id, type, payload, delivery, created_at FROM session_inbox WHERE id = ?",
              ).get(id) as {
                id: string;
                session_id: string;
                type: string;
                payload: string;
                delivery: string;
                created_at: number;
              } | undefined;
              if (existing) {
                if (existing.session_id !== sessionID || existing.type !== item.type) {
                  throw new Error(`Inbox item ID conflict: ${id}`);
                }
                const stored = decodeInboxItem({
                  type: existing.type,
                  payload: JSON.parse(existing.payload),
                  delivery: existing.delivery,
                });
                return {
                  kind: "existing",
                  info: decodeInboxInfo({
                    id: existing.id,
                    sessionID: existing.session_id,
                    time: { created: existing.created_at },
                    ...stored,
                  }),
                };
              }
              const promoted = db.prepare("SELECT id, session_id, payload FROM session_messages WHERE id = ?").get(id) as { id: string; session_id: string; payload: string } | undefined;
              if (promoted) {
                if (promoted.session_id !== sessionID) throw new Error(`Inbox item ID conflict: ${id}`);
                const message = decodeMessageFromStorage(JSON.parse(promoted.payload));
                if (message.type !== item.type) throw new Error(`Inbox item ID conflict: ${id}`);
                let promotedItem: SessionInbox.Item;
                if (message.type === "user" && item.type === "user") {
                  promotedItem = {
                    type: "user",
                    delivery: item.delivery,
                    payload: {
                      text: message.text,
                      files: message.files,
                      agents: message.agents,
                      skills: message.skills,
                      ...(message.metadata ? { metadata: message.metadata } : {}),
                    },
                  };
                } else if (message.type === "synthetic" && item.type === "synthetic") {
                  promotedItem = {
                    type: "synthetic",
                    delivery: item.delivery,
                    payload: {
                      text: message.text,
                      ...(message.description ? { description: message.description } : {}),
                      ...(message.metadata ? { metadata: message.metadata } : {}),
                    },
                  };
                } else {
                  throw new Error(`Inbox item ID conflict: ${id}`);
                }
                return {
                  kind: "existing",
                  info: decodeInboxInfo({
                    id,
                    sessionID,
                    time: { created: DateTime.toEpochMillis(message.time.created) },
                    ...promotedItem,
                  }),
                };
              }
              const data = { sessionID, inboxID: id, item };
              const event = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.InboxEnqueued.type,
                data,
              });
              db.prepare(
                "INSERT INTO session_inbox (id, session_id, type, payload, delivery, enqueued_seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
              ).run(id, sessionID, item.type, JSON.stringify(item.payload), item.delivery, event.aggregateVersion, event.created);
              return {
                kind: "created",
                event,
                info: decodeInboxInfo({
                  id,
                  sessionID,
                  time: { created: event.created },
                  ...item,
                }),
              };
            });
            if (result.kind === "existing") return result.info;
            yield* bus.publish(SessionEvent.InboxEnqueued, { sessionID, inboxID: id, item }, publishOptions(result.event));
            return result.info;
          });

        const listInbox: Interface["listInbox"] = (sessionID) =>
          Effect.sync(() => {
            const rows = db.prepare(
              "SELECT id, session_id, type, payload, delivery, created_at FROM session_inbox WHERE session_id = ? ORDER BY enqueued_seq ASC",
            ).all(sessionID) as {
              id: string;
              session_id: string;
              type: string;
              payload: string;
              delivery: string;
              created_at: number;
            }[];
            return rows.map((row) => {
              const item = decodeInboxItem({
                type: row.type,
                payload: JSON.parse(row.payload),
                delivery: row.delivery,
              });
              return decodeInboxInfo({
                id: row.id,
                sessionID: row.session_id,
                time: { created: row.created_at },
                ...item,
              });
            });
          });

        const cancelInbox: Interface["cancelInbox"] = (sessionID, id) =>
          Effect.gen(function* () {
            const event = transaction(() => {
              const exists = db.prepare("SELECT 1 AS found FROM session_inbox WHERE id = ? AND session_id = ?").get(id, sessionID);
              if (!exists) return undefined;
              const persisted = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.InboxCancelled.type,
                data: { sessionID, inboxID: id },
              });
              db.prepare("DELETE FROM session_inbox WHERE id = ? AND session_id = ?").run(id, sessionID);
              return persisted;
            });
            if (!event) return false;
            yield* bus.publish(SessionEvent.InboxCancelled, { sessionID, inboxID: id }, publishOptions(event));
            return true;
          });

        const completeInboxControl: Interface["completeInboxControl"] = (sessionID, id) =>
          Effect.gen(function* () {
            const event = transaction(() => {
              const row = db.prepare("SELECT type FROM session_inbox WHERE id = ? AND session_id = ?").get(id, sessionID) as { type: string } | undefined;
              if (!row || (row.type !== "compaction" && row.type !== "move")) return undefined;
              const persisted = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.InboxDelivered.type,
                data: { sessionID, inboxID: id },
              });
              db.prepare("DELETE FROM session_inbox WHERE id = ? AND session_id = ?").run(id, sessionID);
              return persisted;
            });
            if (!event) return false;
            yield* bus.publish(SessionEvent.InboxDelivered, { sessionID, inboxID: id }, publishOptions(event));
            return true;
          });
        const setInboxDelivery: Interface["setInboxDelivery"] = (sessionID, id, delivery) =>
          Effect.gen(function* () {
            const result = transaction(() => {
              const row = db.prepare("SELECT delivery FROM session_inbox WHERE id = ? AND session_id = ?").get(id, sessionID) as { delivery: string } | undefined;
              if (!row) return { kind: "missing" as const };
              if (row.delivery === delivery) return { kind: "unchanged" as const };
              const persisted = persistEvent({
                aggregateID: sessionID,
                type: SessionEvent.InboxDeliveryChanged.type,
                data: { sessionID, inboxID: id, delivery },
              });
              db.prepare("UPDATE session_inbox SET delivery = ? WHERE id = ? AND session_id = ?").run(delivery, id, sessionID);
              return { kind: "changed" as const, event: persisted };
            });
            if (result.kind === "missing") return false;
            if (result.kind === "unchanged") return true;
            yield* bus.publish(SessionEvent.InboxDeliveryChanged, { sessionID, inboxID: id, delivery }, publishOptions(result.event));
            return true;
          });

        const rebuildInbox: Interface["rebuildInbox"] = (sessionID) =>
          Effect.sync(() => transaction(() => {
            db.prepare("DELETE FROM session_inbox WHERE session_id = ?").run(sessionID);
            for (const event of readEvents(db, sessionID)) {
              const data = event.data as Record<string, unknown>;
              const inboxID = data.inboxID as SessionMessage.ID;
              if (event.type === SessionEvent.InboxEnqueued.type) {
                const item = decodeInboxItem(data.item);
                db.prepare(
                  "INSERT OR IGNORE INTO session_inbox (id, session_id, type, payload, delivery, enqueued_seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                ).run(inboxID, sessionID, item.type, JSON.stringify(item.payload), item.delivery, event.aggregateVersion, event.created);
              } else if (event.type === SessionEvent.InboxCancelled.type || event.type === SessionEvent.InboxDelivered.type) {
                db.prepare("DELETE FROM session_inbox WHERE id = ? AND session_id = ?").run(inboxID, sessionID);
              } else if (event.type === SessionEvent.InboxDeliveryChanged.type) {
                db.prepare("UPDATE session_inbox SET delivery = ? WHERE id = ? AND session_id = ?").run(data.delivery as SessionInbox.Delivery, inboxID, sessionID);
              }
            }
            const rows = db.prepare("SELECT id, session_id, type, payload, delivery, created_at FROM session_inbox WHERE session_id = ? ORDER BY enqueued_seq ASC").all(sessionID) as { id: string; session_id: string; type: string; payload: string; delivery: string; created_at: number }[];
            return rows.map((row) => {
              const item = decodeInboxItem({ type: row.type, payload: JSON.parse(row.payload), delivery: row.delivery });
              return decodeInboxInfo({ id: row.id, sessionID: row.session_id, time: { created: row.created_at }, ...item });
            });
          }));
        const inboxBoundary: Interface["inboxBoundary"] = (sessionID, reach) =>
          Effect.map(listInbox(sessionID), (items) => planInbox(items.map(toPromotion), reach));

        const promoteInbox: Interface["promoteInbox"] = (sessionID, scope) =>
          Effect.gen(function* () {
            const result = transaction(() => {
              const rows = db.prepare(
                "SELECT id, session_id, type, payload, delivery, created_at FROM session_inbox WHERE session_id = ? ORDER BY enqueued_seq ASC",
              ).all(sessionID) as {
                id: string;
                session_id: string;
                type: string;
                payload: string;
                delivery: string;
                created_at: number;
              }[];
              const pending = rows.map((row) => decodeInboxInfo({
                id: row.id,
                sessionID: row.session_id,
                time: { created: row.created_at },
                ...decodeInboxItem({ type: row.type, payload: JSON.parse(row.payload), delivery: row.delivery }),
              }));
              const boundary = planInbox(pending.map(toPromotion), scope);
              if (boundary._tag === "Control") return { kind: "control" as const };
              if (boundary._tag !== "Promote") return { kind: "empty" as const };
              const byID = new Map(rows.map((row) => [row.id, row]));
              const delivered: { readonly inboxID: SessionMessage.ID; readonly event: StoredEvent }[] = [];
              for (const pendingItem of boundary.items) {
                const row = byID.get(pendingItem.id);
                if (!row) throw new Error("Inbox item disappeared during promotion: " + pendingItem.id);
                const item = decodeInboxItem({ type: row.type, payload: JSON.parse(row.payload), delivery: row.delivery });
                if (item.type !== "user" && item.type !== "synthetic") {
                  throw new Error("Inbox control cannot be promoted: " + item.type);
                }
                const event = persistEvent({
                  aggregateID: sessionID,
                  type: SessionEvent.InboxDelivered.type,
                  data: { sessionID, inboxID: pendingItem.id },
                });
                db.prepare("DELETE FROM session_inbox WHERE id = ? AND session_id = ?").run(pendingItem.id, sessionID);
                const message = item.type === "user"
                  ? decodeMessage({
                      id: pendingItem.id,
                      time: { created: row.created_at },
                      type: "user",
                      text: item.payload.text,
                      files: item.payload.files ?? [],
                      agents: item.payload.agents ?? [],
                      skills: item.payload.skills ?? [],
                      ...(item.payload.metadata ? { metadata: item.payload.metadata } : {}),
                    })
                  : decodeMessage({
                      id: pendingItem.id,
                      time: { created: row.created_at },
                      type: "synthetic",
                      text: item.payload.text,
                      ...(item.payload.description ? { description: item.payload.description } : {}),
                      ...(item.payload.metadata ? { metadata: item.payload.metadata } : {}),
                    });
                const sequence = db.prepare(
                  "SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence FROM session_messages WHERE session_id = ?",
                ).get(sessionID) as { sequence: number };
                db.prepare("INSERT INTO session_messages (id, session_id, sequence, payload) VALUES (?, ?, ?, ?)")
                  .run(message.id, sessionID, sequence.sequence, JSON.stringify(encodeMessageForStorage(message)));
                delivered.push({ inboxID: pendingItem.id, event });
              }
              return { kind: "promoted" as const, delivered };
            });
            if (result.kind === "control") return undefined;
            if (result.kind === "empty") return 0;
            for (const item of result.delivered) {
              yield* bus.publish(SessionEvent.InboxDelivered, { sessionID, inboxID: item.inboxID }, publishOptions(item.event));
            }
            return result.delivered.length;
          });

        const appendMessage: Interface["appendMessage"] = (sessionID, input) =>
          Effect.sync(() => {
            const message = input;
            const exists = db.prepare("SELECT 1 AS found FROM sessions WHERE id = ?").get(sessionID);
            if (!exists) throw new Error(`Session not found: ${sessionID}`);
            const sequence = db.prepare(
              "SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence FROM session_messages WHERE session_id = ?",
            ).get(sessionID) as { sequence: number };
            db.prepare("INSERT INTO session_messages (id, session_id, sequence, payload) VALUES (?, ?, ?, ?)")
              .run(message.id, sessionID, sequence.sequence, JSON.stringify(encodeMessageForStorage(message)));
            return message;
          });

        const messages: Interface["messages"] = (input) =>
          Effect.sync(() => {
            const direction = input.cursor?.direction ?? "next";
            const requestedOrder = input.order ?? "desc";
            const order = direction === "previous"
              ? requestedOrder === "asc" ? "desc" : "asc"
              : requestedOrder;
            const anchor = input.cursor
              ? db.prepare("SELECT sequence FROM session_messages WHERE session_id = ? AND id = ?").get(input.sessionID, input.cursor.id) as { sequence: number } | undefined
              : undefined;
            if (input.cursor && !anchor) return [];
            const conditions = ["session_id = ?"];
            const parameters: (string | number)[] = [input.sessionID];
            if (anchor) {
              conditions.push(order === "asc" ? "sequence > ?" : "sequence < ?");
              parameters.push(anchor.sequence);
            }
            if (input.type !== undefined) {
              conditions.push("json_extract(payload, '$.type') = ?");
              parameters.push(input.type);
            }
            const limit = input.limit === undefined ? undefined : Math.max(1, Math.min(500, Math.floor(input.limit)));
            const statement = `SELECT payload FROM session_messages WHERE ${conditions.join(" AND ")} ORDER BY sequence ${order.toUpperCase()}${limit === undefined ? "" : " LIMIT ?"}`;
            if (limit !== undefined) parameters.push(limit);
            const rows = db.prepare(statement).all(...parameters) as { payload: string }[];
            const decoded = rows.map((row) => decodeMessageFromStorage(JSON.parse(row.payload)));
            return direction === "previous" ? decoded.reverse() : decoded;
          });

        const events: Interface["events"] = (sessionID) =>
          Effect.sync(() => readEvents(db, sessionID));

        const rebuild: Interface["rebuild"] = (sessionID) =>
          Effect.sync(() => transaction(() => {
            let projection: Session.Info | undefined;
            for (const event of readEvents(db, sessionID)) {
              const data = event.data as Record<string, unknown>;
              if (event.type === SessionEvent.Created.type) {
                projection = decodeSession({
                  id: data.sessionID,
                  projectID: data.projectID,
                  location: data.location,
                  ...(typeof data.title === "string" ? { title: data.title } : {}),
                  ...(typeof data.agent === "string" ? { agent: data.agent } : {}),
                  ...(data.model ? { model: data.model } : {}),
                  ...(data.parentID ? { parentID: data.parentID } : {}),
                  ...(data.subpath ? { subpath: data.subpath } : {}),
                  ...(data.metadata ? { metadata: data.metadata } : {}),
                  ...(data.permissions ? { permissions: data.permissions } : {}),
                  cost: 0,
                  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                  time: { created: event.created, updated: event.created },
                });
                continue;
              }
              if (!projection) continue;
              if (event.type === SessionEvent.Deleted.type) {
                projection = undefined;
                continue;
              }
              const updatedTime = { ...projection.time, updated: DateTime.makeUnsafe(event.created) };
              switch (event.type) {
                case SessionEvent.Renamed.type:
                  if (typeof data.title === "string") projection = { ...projection, title: data.title, time: updatedTime };
                  break;
                case SessionEvent.AgentSelected.type:
                  projection = { ...projection, agent: data.agent as Session.Info["agent"], time: updatedTime };
                  break;
                case SessionEvent.ModelSelected.type:
                  projection = { ...projection, model: data.model as Session.Info["model"], time: updatedTime };
                  break;
                case SessionEvent.MetadataUpdated.type:
                  projection = { ...projection, metadata: data.metadata as Session.Info["metadata"], time: updatedTime };
                  break;
                case SessionEvent.Permissions.type:
                  projection = { ...projection, permissions: data.permissions as Session.Info["permissions"], time: updatedTime };
                  break;
                case SessionEvent.Moved.type:
                  projection = {
                    ...projection,
                    location: data.location as Session.Info["location"],
                    projectID: data.projectID as Session.Info["projectID"],
                    subpath: data.subpath as Session.Info["subpath"],
                    time: updatedTime,
                  };
                  break;
                case SessionEvent.Viewed.type:
                  projection = {
                    ...projection,
                    time: { ...updatedTime, viewed: DateTime.makeUnsafe(Number(data.idle)) },
                  };
                  break;
                case SessionEvent.Archived.type:
                  projection = { ...projection, time: { ...updatedTime, archived: DateTime.makeUnsafe(event.created) } };
                  break;
                case SessionEvent.Unarchived.type:
                  projection = { ...projection, time: { ...updatedTime, archived: undefined } };
                  break;
                case SessionEvent.UsageRecorded.type:
                  projection = {
                    ...projection,
                    cost: data.cost as Session.Info["cost"],
                    tokens: data.tokens as Session.Info["tokens"],
                    time: updatedTime,
                  };
                  break;
                case SessionEvent.Execution.Started.type: {
                  const { outcome: previousOutcome, ...base } = projection;
                  void previousOutcome;
                  projection = {
                    ...base,
                    time: { ...projection.time, busy: DateTime.makeUnsafe(event.created), updated: updatedTime.updated },
                  };
                  break;
                }
                case SessionEvent.Execution.Succeeded.type:
                case SessionEvent.Execution.Failed.type:
                case SessionEvent.Execution.Interrupted.type: {
                  const { busy: previousBusy, ...time } = projection.time;
                  void previousBusy;
                  const outcome = event.type === SessionEvent.Execution.Succeeded.type
                    ? "succeeded"
                    : event.type === SessionEvent.Execution.Failed.type
                      ? "failed"
                      : "interrupted";
                  projection = {
                    ...projection,
                    outcome,
                    time: { ...time, idle: DateTime.makeUnsafe(event.created), updated: updatedTime.updated },
                  };
                  break;
                }
                case SessionEvent.Forked.type:
                  projection = {
                    ...projection,
                    parentID: data.parentID as Session.Info["parentID"],
                    fork: {
                      sessionID: data.parentID as Session.ID,
                      boundary: data.boundary as Session.ForkBoundary,
                    },
                    time: updatedTime,
                  };
                  break;
              }
            }
            if (!projection) {
              db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionID);
              return undefined;
            }
            const created = DateTime.toEpochMillis(projection.time.created);
            const updated = DateTime.toEpochMillis(projection.time.updated);
            const payload = JSON.stringify(encodeSessionForStorage(projection));
            const exists = db.prepare("SELECT 1 AS found FROM sessions WHERE id = ?").get(sessionID);
            if (exists) {
              db.prepare("UPDATE sessions SET project_id = ?, created_at = ?, updated_at = ?, payload = ? WHERE id = ?")
                .run(projection.projectID, created, updated, payload, sessionID);
            } else {
              db.prepare("INSERT INTO sessions (id, project_id, created_at, updated_at, payload) VALUES (?, ?, ?, ?, ?)")
                .run(sessionID, projection.projectID, created, updated, payload);
            }
            return projection;
          }));

        return Service.of({ create, get, list, rename, move, startExecution, succeedExecution, failExecution, interruptExecution, listExecutionClaims, delete: remove, admitInbox, listInbox, cancelInbox, completeInboxControl, setInboxDelivery, rebuildInbox, inboxBoundary, promoteInbox, appendMessage, messages, events, recordEvent, rebuild, close });
      }),
    ),
    Bus.layer({ path: options.path }),
  );
