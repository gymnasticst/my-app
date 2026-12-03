/**
 * OpenCode-derived integration registry and connection resolver.
 * Upstream: packages/core/src/integration.ts and packages/core/src/integration/connection.ts
 * Revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports integration registration, saved/environment connection discovery,
 * key/external credential creation, activation, removal and runtime status projection.
 * OAuth/command attempt engines, refresh/revoke callbacks and form validation remain open.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Schema } from "effect";
import { Connection as ConnectionSchema } from "../../schema/src/connection.js";
import { Credential as CredentialSchema } from "../../schema/src/credential.js";
import { Integration as IntegrationSchema } from "../../schema/src/integration.js";
import type { Form as FormSchema } from "../../schema/src/form.js";
import * as Bus from "./bus.js";
import * as CredentialStore from "./credential-store.js";
import * as Form from "./form.js";
import * as OAuthAttemptRuntime from "./oauth-attempt-runtime.js";

export const ID = IntegrationSchema.ID;
export type ID = IntegrationSchema.ID;
export const MethodID = IntegrationSchema.MethodID;
export type MethodID = IntegrationSchema.MethodID;
export const Method = IntegrationSchema.Method;
export type Method = IntegrationSchema.Method;
export const Info = IntegrationSchema.Info;
export type Info = IntegrationSchema.Info;
export const Event = IntegrationSchema.Event;

export class MethodNotFoundError extends Schema.TaggedError<MethodNotFoundError>()(
  "IntegrationRuntime.MethodNotFoundError",
  { integrationID: ID, methodID: Schema.String },
) {
  override get message() {
    return `Integration method not found: ${this.integrationID}/${this.methodID}`;
  }
}

export class FormFlowUnavailableError extends Schema.TaggedError<FormFlowUnavailableError>()(
  "IntegrationRuntime.FormFlowUnavailableError",
  { integrationID: ID, methodID: Schema.String },
) {
  override get message() {
    return `Integration method requires a form flow that is not yet available: ${this.integrationID}/${this.methodID}`;
  }
}

export class CredentialUnavailableError extends Schema.TaggedError<CredentialUnavailableError>()(
  "IntegrationRuntime.CredentialUnavailableError",
  { credentialID: CredentialStore.ID },
) {
  override get message() {
    return `Credential not found: ${this.credentialID}`;
  }
}

export class InvalidAnswerError extends Schema.TaggedError<InvalidAnswerError>()(
  "IntegrationRuntime.InvalidAnswerError",
  { integrationID: ID, methodID: Schema.String, detail: Schema.String },
) {
  override get message() {
    return `Invalid answer for ${this.integrationID}/${this.methodID}: ${this.detail}`;
  }
}

export interface Interface {
  readonly register: (input: {
    readonly id: ID;
    readonly name: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly methods: readonly Method[];
    readonly implementations?: readonly OAuthAttemptRuntime.OAuthImplementation[];
  }) => Effect.Effect<void, MethodNotFoundError>;
  readonly unregister: (id: ID) => Effect.Effect<void>;
  readonly get: (id: ID) => Effect.Effect<Info | undefined>;
  readonly list: () => Effect.Effect<Info[]>;
  readonly connection: {
    readonly active: (integrationID: ID) => Effect.Effect<ConnectionSchema.Info | undefined>;
    readonly resolve: (connection: ConnectionSchema.Info) => Effect.Effect<CredentialSchema.Value | undefined, OAuthAttemptRuntime.AuthorizationError>;
    readonly key: (input: {
      readonly integrationID: ID;
      readonly key: string;
      readonly answer?: FormSchema.Answer;
      readonly label?: string;
    }) => Effect.Effect<CredentialStore.StoredInfo, MethodNotFoundError | FormFlowUnavailableError | InvalidAnswerError>;
    readonly external: (input: {
      readonly integrationID: ID;
      readonly methodID: MethodID;
      readonly answer?: FormSchema.Answer;
      readonly label?: string;
    }) => Effect.Effect<CredentialStore.StoredInfo, MethodNotFoundError | FormFlowUnavailableError | InvalidAnswerError>;
    readonly activate: (credentialID: CredentialStore.ID) => Effect.Effect<void, CredentialUnavailableError>;
    readonly remove: (credentialID: CredentialStore.ID) => Effect.Effect<void, CredentialUnavailableError>;
    readonly status: (input: {
      readonly integrationID: ID;
      readonly connection: ConnectionSchema.Info;
      readonly status: ConnectionSchema.Status | undefined;
    }) => Effect.Effect<void>;
  };
    readonly oauth: {
      readonly connect: (input: OAuthAttemptRuntime.ConnectInput) => Effect.Effect<
        IntegrationSchema.Attempt,
        OAuthAttemptRuntime.AuthorizationError | Form.InvalidAnswerError
      >;
      readonly status: (input: OAuthAttemptRuntime.AttemptInput) => Effect.Effect<
        IntegrationSchema.AttemptStatus,
        OAuthAttemptRuntime.AttemptNotFoundError
      >;
      readonly complete: (input: OAuthAttemptRuntime.CompleteInput) => Effect.Effect<
        void,
        OAuthAttemptRuntime.AttemptNotFoundError | OAuthAttemptRuntime.CodeRequiredError |
          OAuthAttemptRuntime.AlreadyCompletingError | OAuthAttemptRuntime.AuthorizationError
      >;
      readonly cancel: (input: OAuthAttemptRuntime.AttemptInput) => Effect.Effect<void>;
    };
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/IntegrationRuntime") {}

type Entry = {
  readonly id: ID;
  readonly name: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly methods: readonly Method[];
};

const connectionKey = (connection: ConnectionSchema.Info) =>
  connection.type === "credential" ? `credential:${connection.id}` : `env:${connection.name}`;

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service;
    const credentials = yield* CredentialStore.Service;
    const oauthRuntime = yield* OAuthAttemptRuntime.Service;
    const integrations = new Map<ID, Entry>();
    const statuses = new Map<string, ConnectionSchema.Status>();

    const savedConnections = (saved: readonly CredentialStore.StoredInfo[]): ConnectionSchema.Info[] =>
      saved.map((credential) => {
        const key = {
          type: "credential" as const,
          id: credential.id,
          label: credential.label,
          method: credential.value.type,
        };
        const status = statuses.get(`${credential.integrationID}:${connectionKey(key)}`);
        return status ? { ...key, status } : key;
      });

    const envConnections = (entry: Entry | undefined): ConnectionSchema.Info[] =>
      (entry?.methods ?? [])
        .filter((method): method is IntegrationSchema.EnvMethod => method.type === "env")
        .flatMap((method) => method.names.filter((name) => Boolean(process.env[name])))
        .map((name) => {
          const connection = { type: "env" as const, name };
          const status = entry && statuses.get(`${entry.id}:${connectionKey(connection)}`);
          return status ? { ...connection, status } : connection;
        });

    const project = (entry: Entry, saved: readonly CredentialStore.StoredInfo[]): Info =>
      Schema.decodeUnknownSync(IntegrationSchema.Info)({
        id: entry.id,
        name: entry.name,
        ...(entry.metadata === undefined ? {} : { metadata: entry.metadata }),
        methods: entry.methods,
        connections: [...savedConnections(saved), ...envConnections(entry)],
      });

    const notify = () => bus.publish(Event.Updated, {}).pipe(Effect.asVoid);

    const get: Interface["get"] = (id) =>
      Effect.gen(function* () {
        const entry = integrations.get(id);
        if (!entry) return undefined;
        return project(entry, yield* credentials.list(id));
      });

    const list: Interface["list"] = () =>
      Effect.gen(function* () {
        const saved = Map.groupBy(yield* credentials.all(), (credential) => credential.integrationID);
        return Array.from(integrations.values())
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((entry) => project(entry, saved.get(entry.id) ?? []));
      });

    const active: Interface["connection"]["active"] = (integrationID) =>
      Effect.gen(function* () {
        const saved = yield* credentials.list(integrationID);
        const selected = saved.find((credential) => credential.active);
        if (selected) return savedConnections([selected])[0];
        return envConnections(integrations.get(integrationID))[0];
      });

    const resolve: Interface["connection"]["resolve"] = (connection) =>
      Effect.gen(function* () {
        if (connection.type === "env") {
          const value = process.env[connection.name]?.trim();
          return value
            ? CredentialStore.Key.make({ type: "key", key: value })
            : undefined;
        }
        const stored = yield* credentials.get(connection.id);
        if (stored?.value.type !== "oauth") return stored?.value;
        return yield* oauthRuntime.refresh({
          integrationID: stored.integrationID,
          credentialID: stored.id,
          credential: stored.value,
        });
      });

    const key: Interface["connection"]["key"] = (input) =>
      Effect.gen(function* () {
        const entry = integrations.get(input.integrationID);
        const method = entry?.methods.find((candidate) => candidate.type === "key");
        if (!method) return yield* new MethodNotFoundError({
          integrationID: input.integrationID,
          methodID: "key",
        });
        if (method.form) {
          if (!input.answer) return yield* new FormFlowUnavailableError({
            integrationID: input.integrationID,
            methodID: "key",
          });
          const invalid = Form.validateAnswer(method.form, input.answer);
          if (invalid) return yield* new InvalidAnswerError({
            integrationID: input.integrationID,
            methodID: "key",
            detail: invalid,
          });
        } else if (input.answer && Object.keys(input.answer).length > 0) {
          return yield* new FormFlowUnavailableError({
            integrationID: input.integrationID,
            methodID: "key",
          });
        }
        if (!input.key.trim()) return yield* new FormFlowUnavailableError({
          integrationID: input.integrationID,
          methodID: "key",
        });
        const credential = yield* credentials.create({
          integrationID: input.integrationID,
          label: input.label,
          value: CredentialStore.Key.make({
            type: "key",
            key: input.key.trim(),
            ...(input.answer && Object.keys(input.answer).length ? { metadata: input.answer } : {}),
          }),
        });
        yield* notify();
        return credential;
      });

    const external: Interface["connection"]["external"] = (input) =>
      Effect.gen(function* () {
        const entry = integrations.get(input.integrationID);
        const method = entry?.methods.find(
          (candidate) => candidate.type === "external" && candidate.id === input.methodID,
        );
        if (!method || method.type !== "external") return yield* new MethodNotFoundError({
          integrationID: input.integrationID,
          methodID: input.methodID,
        });
        if (method.form) {
          if (!input.answer) return yield* new FormFlowUnavailableError({
            integrationID: input.integrationID,
            methodID: input.methodID,
          });
          const invalid = Form.validateAnswer(method.form, input.answer);
          if (invalid) return yield* new InvalidAnswerError({
            integrationID: input.integrationID,
            methodID: input.methodID,
            detail: invalid,
          });
        } else if (input.answer && Object.keys(input.answer).length > 0) {
          return yield* new FormFlowUnavailableError({
            integrationID: input.integrationID,
            methodID: input.methodID,
          });
        }
        const credential = yield* credentials.create({
          integrationID: input.integrationID,
          label: input.label,
          value: CredentialStore.External.make({
            type: "external",
            methodID: method.id,
            ...(input.answer && Object.keys(input.answer).length ? { metadata: input.answer } : {}),
          }),
        });
        yield* notify();
        return credential;
      });

    const activate: Interface["connection"]["activate"] = (credentialID) =>
      Effect.gen(function* () {
        const credential = yield* credentials.get(credentialID);
        if (!credential) return yield* new CredentialUnavailableError({ credentialID });
        yield* credentials.activate(credentialID);
        yield* notify();
      });

    const remove: Interface["connection"]["remove"] = (credentialID) =>
      Effect.gen(function* () {
        const credential = yield* credentials.get(credentialID);
        if (!credential) return yield* new CredentialUnavailableError({ credentialID });
        if (credential.value.type === "oauth") {
          yield* oauthRuntime.revoke({
            integrationID: credential.integrationID,
            credential: credential.value,
          });
        }
        yield* credentials.remove(credentialID);
        yield* notify();
      });

    const status: Interface["connection"]["status"] = (input) =>
      Effect.gen(function* () {
        const key = `${input.integrationID}:${connectionKey(input.connection)}`;
        const previous = statuses.get(key);
        if (JSON.stringify(previous) === JSON.stringify(input.status)) return;
        if (input.status) statuses.set(key, input.status);
        else statuses.delete(key);
        yield* notify();
      });

    return Service.of({
      register: Effect.fn("IntegrationRuntime.register")(function* (input) {
        const methods = input.methods.map((method) => Schema.decodeUnknownSync(IntegrationSchema.Method)(method));
        for (const implementation of input.implementations ?? []) {
          const registered = methods.some(
            (method) => method.type === "oauth" && method.id === implementation.method.id,
          );
          if (!registered) return yield* new MethodNotFoundError({
            integrationID: input.id,
            methodID: implementation.method.id,
          });
          yield* oauthRuntime.register(implementation);
        }
        integrations.set(input.id, {
          id: input.id,
          name: input.name,
          ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
          methods,
        });
        yield* notify();
      }),
      unregister: Effect.fn("IntegrationRuntime.unregister")(function* (id) {
        if (!integrations.delete(id)) return;
        for (const key of statuses.keys()) if (key.startsWith(`${id}:`)) statuses.delete(key);
        yield* oauthRuntime.unregister(id);
        yield* notify();
      }),
      get,
      list,
      connection: { active, resolve, key, external, activate, remove, status },
      oauth: {
        connect: oauthRuntime.connect,
        status: oauthRuntime.status,
        complete: oauthRuntime.complete,
        cancel: oauthRuntime.cancel,
      },
    });
  }),
);

const dependencies = (options: CredentialStore.Options) =>
  Layer.provideMerge(CredentialStore.layer(options), Bus.layer());
const oauth = (options: CredentialStore.Options) =>
  Layer.provideMerge(OAuthAttemptRuntime.layer, dependencies(options));

export const live = (options: CredentialStore.Options = {}) =>
  Layer.provideMerge(layer, oauth(options));

export * as IntegrationRuntime from "./integration-runtime.js";

export { AuthorizationError } from "./oauth-attempt-runtime.js";
