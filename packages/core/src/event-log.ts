/**
 * Durable aggregate event log ported from OpenCode's event/bus boundary.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 *
 * This service owns ordered, versioned event persistence and replay snapshots.
 * Live PubSub delivery and transactional domain projectors are intentionally
 * composed by the Bus/application layer rather than hidden in this store.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { DatabaseSync } from "node:sqlite";
import { Context, Effect, Layer, Schema } from "effect";
import { DurableEventManifest } from "../../schema/src/durable-event-manifest.js";
import { Event } from "../../schema/src/event.js";
import { Location } from "../../schema/src/location.js";
import { EventLog } from "../../schema/src/event-log.js";

export interface Stored {
  readonly id: Event.ID;
  readonly aggregateID: string;
  readonly seq: Event.Seq;
  readonly type: string;
  readonly created: number;
  readonly version: Event.Version;
  readonly data: unknown;
  readonly location?: Location.Ref;
  readonly metadata?: Record<string, unknown>;
}

export interface AppendBatchInput {
  readonly definition: Event.DurableDefinition;
  readonly data: unknown;
  readonly options?: { readonly id?: Event.ID; readonly created?: number; readonly ownerID?: string; readonly strictOwner?: boolean; readonly location?: Location.Ref; readonly metadata?: Record<string, unknown> };
}

export interface ReadResult {
  readonly events: ReadonlyArray<Event.Payload>;
  readonly synced: EventLog.Synced;
}

export interface Interface {
  readonly append: <D extends Event.DurableDefinition>(
    definition: D,
    data: Event.Data<D>,
    options?: { readonly id?: Event.ID; readonly created?: number; readonly ownerID?: string; readonly strictOwner?: boolean; readonly location?: Location.Ref; readonly metadata?: Record<string, unknown> },
  ) => Effect.Effect<Event.Payload<D>>;
  readonly appendBatch: (events: ReadonlyArray<AppendBatchInput>) => Effect.Effect<ReadonlyArray<Event.Payload>>;
  /** Captures a stable watermark and returns every event after the cursor through that watermark. */
  readonly read: (input: { readonly aggregateID: string; readonly after?: number }) => Effect.Effect<ReadResult>;
  readonly latest: (aggregateID: string) => Effect.Effect<number>;
  readonly getByID: (id: Event.ID) => Effect.Effect<Event.Payload | undefined>;
  readonly claim: (aggregateID: string, ownerID: string) => Effect.Effect<void>;
  readonly release: (aggregateID: string, ownerID?: string) => Effect.Effect<boolean>;
  readonly owner: (aggregateID: string) => Effect.Effect<string | undefined>;
  readonly remove: (aggregateID: string) => Effect.Effect<void>;
  readonly close: () => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/DurableEventLog") {}

export interface Options {
  readonly path?: string;
}

const schema = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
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
CREATE INDEX IF NOT EXISTS event_log_aggregate_sequence
  ON event_log(aggregate_id, seq);
CREATE TABLE IF NOT EXISTS event_log_owners (
  aggregate_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL
);
`;

const durable = DurableEventManifest.Durable;

export const layer = (options: Options = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = yield* Effect.sync(() => {
        const database = new DatabaseSync(options.path ?? ":memory:");
        database.exec(schema);
        const columns = new Set((database.prepare("PRAGMA table_info(event_log)").all() as Array<{ name: string }>).map((column) => column.name));
        if (!columns.has("location")) database.exec("ALTER TABLE event_log ADD COLUMN location TEXT");
        if (!columns.has("metadata")) database.exec("ALTER TABLE event_log ADD COLUMN metadata TEXT");
        return database;
      });
      let closed = false;

      const transaction = <A>(run: () => A): A => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const result = run();
          db.exec("COMMIT");
          return result;
        } catch (cause) {
          try { db.exec("ROLLBACK"); } catch { /* retain the original error */ }
          throw cause;
        }
      };

      const append: Interface["append"] = (definition, input, appendOptions) =>
        Effect.sync(() => {
          const registered = durable.get(Event.versionedType(definition.type, definition.durable.version));
          if (!registered || registered.durable.version !== definition.durable.version) {
            throw new Error(`Durable event definition is not registered: ${definition.type}@${definition.durable.version}`);
          }
          const data = Schema.decodeUnknownSync(definition.data)(input);
          const aggregateID = (data as Record<string, unknown>)[definition.durable.aggregate];
          if (typeof aggregateID !== "string" || aggregateID.length === 0) {
            throw new Error(`Durable event ${definition.type} requires string aggregate field ${definition.durable.aggregate}`);
          }
          const encoded = Schema.encodeUnknownSync(definition.data)(data);
          const id = appendOptions?.id ?? Event.ID.create();
          const created = appendOptions?.created ?? Date.now();
          const version = Event.Version.make(definition.durable.version);
          const result = transaction(() => {
            if (appendOptions?.strictOwner) {
              const owner = db.prepare("SELECT owner_id FROM event_log_owners WHERE aggregate_id = ?").get(aggregateID) as { owner_id: string } | undefined;
              if (owner && owner.owner_id !== appendOptions.ownerID) {
                throw new Error(`Aggregate ${aggregateID} is owned by ${owner.owner_id}, not ${appendOptions.ownerID ?? "an unspecified owner"}`);
              }
            }
            const row = db.prepare("SELECT seq FROM event_log_sequences WHERE aggregate_id = ?").get(aggregateID) as { seq: number } | undefined;
            const seq = (row?.seq ?? -1) + 1;
            db.prepare(
              "INSERT INTO event_log (id, aggregate_id, seq, type, version, created, payload, location, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ).run(
              id, aggregateID, seq, definition.type, definition.durable.version, created, JSON.stringify(encoded),
              appendOptions?.location ? JSON.stringify(Schema.encodeUnknownSync(Location.Ref)(appendOptions.location)) : null,
              appendOptions?.metadata ? JSON.stringify(appendOptions.metadata) : null,
            );
            db.prepare(
              "INSERT INTO event_log_sequences (aggregate_id, seq) VALUES (?, ?) ON CONFLICT(aggregate_id) DO UPDATE SET seq = excluded.seq",
            ).run(aggregateID, seq);
            return seq;
          });
          return {
            id,
            created,
            type: definition.type,
            durable: {
              aggregateID,
              seq: Event.Seq.make(result),
              version,
            },
            data,
            ...(appendOptions?.location ? { location: Schema.decodeUnknownSync(Location.Ref)(appendOptions.location) } : {}),
            ...(appendOptions?.metadata ? { metadata: appendOptions.metadata } : {}),
          } as Event.Payload<typeof definition>;
        });

      const appendBatch: Interface["appendBatch"] = (items) =>
        Effect.sync(() => transaction(() => {
          const sequences = new Map<string, number>();
          const payloads: Event.Payload[] = [];
          for (const item of items) {
            const definition = item.definition;
            const registered = durable.get(Event.versionedType(definition.type, definition.durable.version));
            if (!registered) {
              throw new Error(`Durable event definition is not registered: ${definition.type}@${definition.durable.version}`);
            }
            const data = Schema.decodeUnknownSync(definition.data)(item.data);
            const aggregateID = (data as Record<string, unknown>)[definition.durable.aggregate];
            if (typeof aggregateID !== "string" || aggregateID.length === 0) {
              throw new Error(`Durable event ${definition.type} requires string aggregate field ${definition.durable.aggregate}`);
            }
            let seq = sequences.get(aggregateID);
            if (seq === undefined) {
              const row = db.prepare("SELECT seq FROM event_log_sequences WHERE aggregate_id = ?").get(aggregateID) as { seq: number } | undefined;
              seq = row?.seq ?? -1;
            }
            seq += 1;
            sequences.set(aggregateID, seq);
            if (item.options?.strictOwner) {
              const owner = db.prepare("SELECT owner_id FROM event_log_owners WHERE aggregate_id = ?").get(aggregateID) as { owner_id: string } | undefined;
              if (owner && owner.owner_id !== item.options.ownerID) {
                throw new Error(`Aggregate ${aggregateID} is owned by ${owner.owner_id}, not ${item.options.ownerID ?? "an unspecified owner"}`);
              }
            }
            const id = item.options?.id ?? Event.ID.create();
            const created = item.options?.created ?? Date.now();
            const encoded = Schema.encodeUnknownSync(definition.data)(data);
            db.prepare(
              "INSERT INTO event_log (id, aggregate_id, seq, type, version, created, payload, location, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ).run(
              id, aggregateID, seq, definition.type, definition.durable.version, created, JSON.stringify(encoded),
              item.options?.location ? JSON.stringify(Schema.encodeUnknownSync(Location.Ref)(item.options.location)) : null,
              item.options?.metadata ? JSON.stringify(item.options.metadata) : null,
            );
            payloads.push({
              id,
              created,
              type: definition.type,
              durable: {
                aggregateID,
                seq: Event.Seq.make(seq),
                version: Event.Version.make(definition.durable.version),
              },
              data,
              ...(item.options?.location ? { location: Schema.decodeUnknownSync(Location.Ref)(item.options.location) } : {}),
              ...(item.options?.metadata ? { metadata: item.options.metadata } : {}),
            } as Event.Payload);
          }
          for (const [aggregateID, seq] of sequences) {
            db.prepare(
              "INSERT INTO event_log_sequences (aggregate_id, seq) VALUES (?, ?) ON CONFLICT(aggregate_id) DO UPDATE SET seq = excluded.seq",
            ).run(aggregateID, seq);
          }
          return payloads;
        }));

      const latest: Interface["latest"] = (aggregateID) =>
        Effect.sync(() => {
          const row = db.prepare("SELECT seq FROM event_log_sequences WHERE aggregate_id = ?").get(aggregateID) as { seq: number } | undefined;
          return row?.seq ?? -1;
        });

      const read: Interface["read"] = (input) =>
        Effect.sync(() => {
          if (!input.aggregateID) throw new Error("aggregateID is required");
          const after = input.after ?? -1;
          if (!Number.isInteger(after) || after < -1) throw new Error("after must be an integer greater than or equal to -1");
          const result = transaction(() => {
            const row = db.prepare("SELECT seq FROM event_log_sequences WHERE aggregate_id = ?").get(input.aggregateID) as { seq: number } | undefined;
            const watermark = row?.seq ?? -1;
            const rows = db.prepare(
              "SELECT id, aggregate_id, seq, type, version, created, payload, location, metadata FROM event_log WHERE aggregate_id = ? AND seq > ? AND seq <= ? ORDER BY seq ASC",
            ).all(input.aggregateID, after, watermark) as Array<{
              id: string; aggregate_id: string; seq: number; type: string;
              version: number; created: number; payload: string; location: string | null; metadata: string | null;
            }>;
            const events = rows.map((row) => {
              const definition = durable.get(Event.versionedType(row.type, row.version));
              if (!definition || definition.durable.version !== row.version) {
                throw new Error(`Unknown durable event schema ${row.type}@${row.version}`);
              }
              const data = Schema.decodeUnknownSync(definition.data)(JSON.parse(row.payload));
              return {
                id: Event.ID.make(row.id),
                created: row.created,
                type: definition.type,
                durable: {
                  aggregateID: row.aggregate_id,
                  seq: Event.Seq.make(row.seq),
                  version: Event.Version.make(row.version),
                },
                data,
                ...(row.location ? { location: Schema.decodeUnknownSync(Location.Ref)(JSON.parse(row.location)) } : {}),
                ...(row.metadata ? { metadata: JSON.parse(row.metadata) as Record<string, unknown> } : {}),
              } as Event.Payload;
            });
            const synced: EventLog.Synced = {
              type: "log.synced",
              aggregateID: input.aggregateID,
              ...(watermark >= 0 ? { seq: Event.Seq.make(watermark) } : {}),
            };
            return { events, synced };
          });
          return result;
        });

      const getByID: Interface["getByID"] = (id) =>
        Effect.sync(() => {
          const row = db.prepare(
            "SELECT id, aggregate_id, seq, type, version, created, payload, location, metadata FROM event_log WHERE id = ?",
          ).get(id) as {
            id: string; aggregate_id: string; seq: number; type: string;
            version: number; created: number; payload: string; location: string | null; metadata: string | null;
          } | undefined;
          if (!row) return undefined;
          const definition = durable.get(Event.versionedType(row.type, row.version));
          if (!definition) throw new Error(`Unknown durable event schema ${row.type}@${row.version}`);
          const data = Schema.decodeUnknownSync(definition.data)(JSON.parse(row.payload));
          return {
            id: Event.ID.make(row.id),
            created: row.created,
            type: definition.type,
            durable: {
              aggregateID: row.aggregate_id,
              seq: Event.Seq.make(row.seq),
              version: Event.Version.make(row.version),
            },
            data,
            ...(row.location ? { location: Schema.decodeUnknownSync(Location.Ref)(JSON.parse(row.location)) } : {}),
            ...(row.metadata ? { metadata: JSON.parse(row.metadata) as Record<string, unknown> } : {}),
          } as Event.Payload;
        });

      const claim: Interface["claim"] = (aggregateID, ownerID) =>
        Effect.sync(() => transaction(() => {
          if (!aggregateID || !ownerID) throw new Error("aggregateID and ownerID are required");
          const current = db.prepare("SELECT owner_id FROM event_log_owners WHERE aggregate_id = ?").get(aggregateID) as { owner_id: string } | undefined;
          if (current && current.owner_id !== ownerID) {
            throw new Error(`Aggregate ${aggregateID} is already claimed by ${current.owner_id}`);
          }
          db.prepare(
            "INSERT INTO event_log_owners (aggregate_id, owner_id, claimed_at) VALUES (?, ?, ?) ON CONFLICT(aggregate_id) DO UPDATE SET owner_id = excluded.owner_id, claimed_at = excluded.claimed_at",
          ).run(aggregateID, ownerID, Date.now());
        }));

      const release: Interface["release"] = (aggregateID, ownerID) =>
        Effect.sync(() => {
          const result = ownerID === undefined
            ? db.prepare("DELETE FROM event_log_owners WHERE aggregate_id = ?").run(aggregateID)
            : db.prepare("DELETE FROM event_log_owners WHERE aggregate_id = ? AND owner_id = ?").run(aggregateID, ownerID);
          return Number(result.changes) > 0;
        });

      const owner: Interface["owner"] = (aggregateID) =>
        Effect.sync(() => {
          const row = db.prepare("SELECT owner_id FROM event_log_owners WHERE aggregate_id = ?").get(aggregateID) as { owner_id: string } | undefined;
          return row?.owner_id;
        });

      const remove: Interface["remove"] = (aggregateID) =>
        Effect.sync(() => transaction(() => {
          db.prepare("DELETE FROM event_log WHERE aggregate_id = ?").run(aggregateID);
          db.prepare("DELETE FROM event_log_sequences WHERE aggregate_id = ?").run(aggregateID);
          db.prepare("DELETE FROM event_log_owners WHERE aggregate_id = ?").run(aggregateID);
        }));

      const close = () => Effect.sync(() => {
        if (closed) return;
        closed = true;
        db.close();
      });

      yield* Effect.addFinalizer(close);
      return Service.of({ append, appendBatch, read, latest, getByID, claim, release, owner, remove, close });
    }),
  );
