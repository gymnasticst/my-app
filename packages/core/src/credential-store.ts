/**
 * OpenCode-derived durable credential store.
 * Upstream: packages/core/src/credential.ts and packages/core/src/credential/sql.ts
 * Revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This first slice ports credential persistence, active-connection selection and
 * lifecycle events. OAuth refresh coordination and Integration service composition
 * remain separate work; this module never reads the legacy auth.json store.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { Context, Effect, Layer, Schema } from "effect";
import { Credential as CredentialSchema } from "../../schema/src/credential.js";
import { Integration } from "../../schema/src/integration.js";
import * as Bus from "./bus.js";

export const ID = CredentialSchema.ID;
export type ID = CredentialSchema.ID;
export const Value = CredentialSchema.Value;
export type Value = CredentialSchema.Value;
export const OAuth = CredentialSchema.OAuth;
export type OAuth = CredentialSchema.OAuth;
export const Key = CredentialSchema.Key;
export type Key = CredentialSchema.Key;
export const External = CredentialSchema.External;
export type External = CredentialSchema.External;
export const Event = CredentialSchema.Event;

export class Info extends Schema.Class<Info>("Credential.Info")({
  id: ID,
  integrationID: Integration.ID,
  label: Schema.String,
  value: Value,
}) {}

export interface StoredInfo extends Info {
  readonly active: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface Interface {
  readonly all: () => Effect.Effect<StoredInfo[]>;
  readonly list: (integrationID: Integration.ID) => Effect.Effect<StoredInfo[]>;
  readonly get: (id: ID) => Effect.Effect<StoredInfo | undefined>;
  readonly active: (integrationID: Integration.ID) => Effect.Effect<StoredInfo | undefined>;
  readonly create: (input: {
    readonly id?: ID;
    readonly integrationID: Integration.ID;
    readonly value: Value;
    readonly label?: string;
    readonly activate?: boolean;
  }) => Effect.Effect<StoredInfo>;
  readonly activate: (id: ID) => Effect.Effect<boolean>;
  readonly update: (id: ID, updates: Partial<Pick<Info, "label" | "value">>) => Effect.Effect<boolean>;
  readonly remove: (id: ID) => Effect.Effect<boolean>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/CredentialStore") {}

export interface Options {
  readonly path?: string;
}

const schema = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS credential (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL,
  label TEXT NOT NULL,
  value TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  time_created INTEGER NOT NULL,
  time_updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS credential_integration_active
  ON credential(integration_id, active DESC, time_created DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS credential_one_active_per_integration
  ON credential(integration_id) WHERE active = 1;
`;

const decodeValue = Schema.decodeUnknownSync(Value);
const encode = (row: Record<string, unknown>): StoredInfo => {
  const value = JSON.parse(String(row.value)) as unknown;
  return Object.assign(new Info({
    id: ID.make(String(row.id)),
    integrationID: Integration.ID.make(String(row.integration_id)),
    label: String(row.label),
    value: decodeValue(value),
  }), {
    active: Number(row.active) === 1,
    createdAt: Number(row.time_created),
    updatedAt: Number(row.time_updated),
  });
};

const selectColumns = "id, integration_id, label, value, active, time_created, time_updated";

const transact = <A>(db: DatabaseSync, run: () => A): A => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = run();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
};

export const layer = (options: Options = {}) => Layer.effect(
    Service,
    Effect.gen(function* () {
      const bus = yield* Bus.Service;
      const override = process.env.CODEAGENT_DB?.trim();
      const dataDir = process.env.CODEAGENT_DATA_DIR?.trim() || join(
        process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share"),
        "ca",
      );
      const configured = options.path ?? override;
      const path = configured === ":memory:" ? configured : configured ? (isAbsolute(configured) ? configured : resolve(configured)) : join(dataDir, "ca.db");
      if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const handle = new DatabaseSync(path);
          handle.exec(schema);
          if (path !== ":memory:" && process.platform !== "win32") chmodSync(path, 0o600);
          return handle;
        }),
        (handle) => Effect.sync(() => handle.close()),
      );

      const query = (where = "", params: readonly (string | number)[] = []) =>
        Effect.sync(() => db.prepare(`SELECT ${selectColumns} FROM credential ${where} ORDER BY active DESC, time_created DESC, id DESC`)
          .all(...params) as Record<string, unknown>[])
          .pipe(Effect.map((rows) => rows.map(encode)));

      const get: Interface["get"] = (id) =>
        Effect.sync(() => db.prepare(`SELECT ${selectColumns} FROM credential WHERE id = ?`).get(id) as Record<string, unknown> | undefined)
          .pipe(Effect.map((row) => row ? encode(row) : undefined));

      const list: Interface["list"] = (integrationID) =>
        query("WHERE integration_id = ?", [integrationID]);

      const active: Interface["active"] = (integrationID) =>
        Effect.map(query("WHERE integration_id = ?", [integrationID]), (rows) => rows.find((row) => row.active));

      const publishUpdated = (integrationID: Integration.ID, credentialID: ID) =>
        bus.publish(Event.Updated, { integrationID, credentialID }).pipe(Effect.asVoid);

      const create: Interface["create"] = (input) =>
        Effect.gen(function* () {
          const now = Date.now();
          const id = input.id ?? ID.create();
          const label = input.label ?? "default";
          const credential = yield* Effect.sync(() => transact(db, () => {
            const current = db.prepare(
              "SELECT id, active FROM credential WHERE integration_id = ? ORDER BY active DESC, time_created DESC, id DESC LIMIT 1",
            ).get(input.integrationID) as { id: string; active: number } | undefined;
            const shouldActivate = input.activate !== false || !current;
            if (shouldActivate) {
              db.prepare("UPDATE credential SET active = 0 WHERE integration_id = ?").run(input.integrationID);
            } else if (current && current.active !== 1) {
              db.prepare("UPDATE credential SET active = 1 WHERE id = ?").run(current.id);
            }
            db.prepare(`INSERT INTO credential (${selectColumns}) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
              id, input.integrationID, label, JSON.stringify(decodeValue(input.value)),
              shouldActivate ? 1 : 0, now, now,
            );
            const row = db.prepare(`SELECT ${selectColumns} FROM credential WHERE id = ?`).get(id) as Record<string, unknown>;
            return encode(row);
          }));
          yield* publishUpdated(input.integrationID, id);
          if (credential.active)
            yield* bus.publish(Event.Switched, { integrationID: input.integrationID, credentialID: id });
          return credential;
        });

      const activate: Interface["activate"] = (id) =>
        Effect.gen(function* () {
          const integrationID = yield* Effect.sync(() => transact(db, () => {
            const row = db.prepare("SELECT integration_id, active FROM credential WHERE id = ?").get(id) as
              | { integration_id: string; active: number }
              | undefined;
            if (!row) return undefined;
            if (row.active === 1) return undefined;
            db.prepare("UPDATE credential SET active = 0 WHERE integration_id = ?").run(row.integration_id);
            db.prepare("UPDATE credential SET active = 1, time_updated = ? WHERE id = ?").run(Date.now(), id);
            return Integration.ID.make(row.integration_id);
          }));
          if (!integrationID) return false;
          yield* bus.publish(Event.Switched, { integrationID, credentialID: id });
          return true;
        });

      const update: Interface["update"] = (id, updates) =>
        Effect.gen(function* () {
          if (updates.label === undefined && updates.value === undefined) return false;
          const result = yield* Effect.sync(() => {
            const current = db.prepare("SELECT integration_id, label FROM credential WHERE id = ?").get(id) as
              | { integration_id: string; label: string }
              | undefined;
            if (!current) return undefined;
            if (updates.label === undefined && updates.value === undefined) return undefined;
            if (updates.value === undefined) {
              db.prepare("UPDATE credential SET label = ?, time_updated = ? WHERE id = ?").run(
                updates.label ?? current.label,
                Date.now(),
                id,
              );
            } else {
              db.prepare("UPDATE credential SET label = ?, value = ?, time_updated = ? WHERE id = ?").run(
                updates.label ?? current.label,
                JSON.stringify(decodeValue(updates.value)),
                Date.now(),
                id,
              );
            }
            return Integration.ID.make(current.integration_id);
          });
          if (!result) return false;
          yield* publishUpdated(result, id);
          return true;
        });

      const remove: Interface["remove"] = (id) =>
        Effect.gen(function* () {
          const result = yield* Effect.sync(() => transact(db, () => {
            const current = db.prepare("SELECT integration_id, active FROM credential WHERE id = ?").get(id) as
              | { integration_id: string; active: number }
              | undefined;
            if (!current) return undefined;
            db.prepare("DELETE FROM credential WHERE id = ?").run(id);
            let replacement: string | undefined;
            if (current.active === 1) {
              const next = db.prepare(
                "SELECT id FROM credential WHERE integration_id = ? ORDER BY time_created DESC, id DESC LIMIT 1",
              ).get(current.integration_id) as { id: string } | undefined;
              replacement = next?.id;
              if (replacement) db.prepare("UPDATE credential SET active = 1, time_updated = ? WHERE id = ?").run(Date.now(), replacement);
            }
            return { integrationID: Integration.ID.make(current.integration_id), replacement };
          }));
          if (!result) return false;
          yield* publishUpdated(result.integrationID, id);
          if (result.replacement) {
            yield* bus.publish(Event.Switched, {
              integrationID: result.integrationID,
              credentialID: ID.make(result.replacement),
            });
          }
          return true;
        });

      return Service.of({
        all: () => query(),
        list,
        get,
        active,
        create,
        activate,
        update,
        remove,
      });
    }),
  );

export const live = (options: Options = {}) => Layer.provide(layer(options), Bus.layer());

export * as CredentialStore from "./credential-store.js";
