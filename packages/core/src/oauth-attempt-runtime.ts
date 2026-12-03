/**
 * OpenCode-derived OAuth attempt and credential lifecycle runtime.
 * Upstream: packages/core/src/integration.ts (OAuthAuthorization, connect/complete/status/cancel).
 * Revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Supports scoped auto/code attempts, expiry, cancellation, terminal retention,
 * credential persistence, refresh and best-effort remote revoke.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Cause, Clock, Context, Duration, Effect, Exit, Layer, Schema, Scope, SynchronizedRef } from "effect";
import { Credential as CredentialSchema } from "../../schema/src/credential.js";
import { Integration as IntegrationSchema } from "../../schema/src/integration.js";
import type { Form as FormSchema } from "../../schema/src/form.js";
import * as Form from "./form.js";
import * as CredentialStore from "./credential-store.js";

const ATTEMPT_LIFETIME = Duration.toMillis(Duration.minutes(10));
const TERMINAL_RETENTION = Duration.toMillis(Duration.minutes(1));
const REFRESH_WINDOW = 60_000;

export type OAuthAuthorization = {
  readonly url: string;
  readonly instructions: string;
  readonly expiresAt?: number;
} & (
  | {
      readonly mode: "auto";
      readonly callback: Effect.Effect<CredentialSchema.OAuth, unknown>;
      readonly submit?: (redirect: string) => Effect.Effect<void, unknown>;
    }
  | {
      readonly mode: "code";
      readonly callback: (code: string) => Effect.Effect<CredentialSchema.OAuth, unknown>;
    }
);

export interface OAuthImplementation {
  readonly integrationID: IntegrationSchema.ID;
  readonly method: IntegrationSchema.OAuthMethod;
  readonly authorize: (answer: FormSchema.Answer) => Effect.Effect<OAuthAuthorization, unknown, Scope.Scope>;
  readonly refresh?: (credential: CredentialSchema.OAuth) => Effect.Effect<CredentialSchema.OAuth, unknown>;
  readonly revoke?: (credential: CredentialSchema.OAuth) => Effect.Effect<void, unknown>;
  readonly label?: (credential: CredentialSchema.OAuth) => string | undefined;
}

export class AuthorizationError extends Schema.TaggedError<AuthorizationError>()(
  "OAuthAttempt.AuthorizationError",
  { cause: Schema.Defect() },
) {
  override get message() {
    const cause = this.cause;
    return cause instanceof Error && cause.message ? cause.message : "Authorization failed";
  }
}

export class AttemptNotFoundError extends Schema.TaggedError<AttemptNotFoundError>()(
  "OAuthAttempt.AttemptNotFoundError",
  { integrationID: IntegrationSchema.ID, attemptID: IntegrationSchema.AttemptID },
) {
  override get message() {
    return `OAuth attempt not found: ${this.integrationID}/${this.attemptID}`;
  }
}

export class CodeRequiredError extends Schema.TaggedError<CodeRequiredError>()(
  "OAuthAttempt.CodeRequiredError",
  { attemptID: IntegrationSchema.AttemptID },
) {
  override get message() {
    return `OAuth authorization code required for attempt: ${this.attemptID}`;
  }
}

export class AlreadyCompletingError extends Schema.TaggedError<AlreadyCompletingError>()(
  "OAuthAttempt.AlreadyCompletingError",
  { attemptID: IntegrationSchema.AttemptID },
) {
  override get message() {
    return `OAuth attempt is already completing: ${this.attemptID}`;
  }
}

export interface ConnectInput {
  readonly integrationID: IntegrationSchema.ID;
  readonly methodID: IntegrationSchema.MethodID;
  readonly answer?: FormSchema.Answer;
  readonly label?: string;
}

export interface AttemptInput {
  readonly integrationID: IntegrationSchema.ID;
  readonly attemptID: IntegrationSchema.AttemptID;
}

export interface CompleteInput extends AttemptInput {
  readonly code?: string;
}

export interface Interface {
  readonly register: (implementation: OAuthImplementation) => Effect.Effect<void>;
  readonly unregister: (integrationID: IntegrationSchema.ID) => Effect.Effect<void>;
  readonly connect: (input: ConnectInput) => Effect.Effect<
    IntegrationSchema.Attempt,
    AuthorizationError | Form.InvalidAnswerError
  >;
  readonly status: (input: AttemptInput) => Effect.Effect<
    IntegrationSchema.AttemptStatus,
    AttemptNotFoundError
  >;
  readonly complete: (input: CompleteInput) => Effect.Effect<
    void,
    AttemptNotFoundError | CodeRequiredError | AlreadyCompletingError | AuthorizationError
  >;
  readonly cancel: (input: AttemptInput) => Effect.Effect<void>;
  readonly refresh: (input: {
    readonly integrationID: IntegrationSchema.ID;
    readonly credentialID: CredentialStore.ID;
    readonly credential: CredentialSchema.OAuth;
  }) => Effect.Effect<CredentialSchema.OAuth, AuthorizationError>;
  readonly revoke: (input: {
    readonly integrationID: IntegrationSchema.ID;
    readonly credential: CredentialSchema.OAuth;
  }) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/OAuthAttemptRuntime") {}

type Time = { readonly created: number; readonly expires: number };
type Terminal = {
  readonly status: "complete" | "failed" | "expired";
  readonly integrationID: IntegrationSchema.ID;
  readonly message?: string;
  readonly removeAt: number;
  readonly time: Time;
};
type Pending = {
  readonly status: "pending";
  readonly completing: boolean;
  readonly persisting: boolean;
  readonly authorization: OAuthAuthorization;
  readonly integrationID: IntegrationSchema.ID;
  readonly methodID: IntegrationSchema.MethodID;
  readonly label?: string;
  readonly scope: Scope.Closeable;
  readonly time: Time;
};
type Entry = Pending | Terminal;
type AttemptRef = SynchronizedRef.SynchronizedRef<Map<IntegrationSchema.AttemptID, Entry>>;

const key = (integrationID: IntegrationSchema.ID, methodID: IntegrationSchema.MethodID) =>
  `${integrationID}:${methodID}`;

const causeMessage = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

export const expiring = (credential: CredentialSchema.OAuth, now: number) =>
  credential.expires <= now + REFRESH_WINDOW;

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const credentials = yield* CredentialStore.Service;
    const parentScope = yield* Scope.Scope;
    const implementations = new Map<string, OAuthImplementation>();
    const attempts: AttemptRef = SynchronizedRef.makeUnsafe(new Map());

    const authorize = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.mapError((cause) => new AuthorizationError({ cause })));

    const close = (scope: Scope.Closeable) =>
      Scope.close(scope, Exit.void).pipe(Effect.forkIn(parentScope, { startImmediately: true }), Effect.asVoid);

    const createCredential = Effect.fnUntraced(function* (input: {
      readonly integrationID: IntegrationSchema.ID;
      readonly label?: string;
      readonly value: CredentialSchema.OAuth;
    }) {
      if (input.label !== undefined) {
        return yield* credentials.create({
          integrationID: input.integrationID,
          label: input.label,
          value: input.value,
        });
      }
      const implementation = implementations.get(key(input.integrationID, input.value.methodID));
      const suggested = implementation?.label?.(input.value);
      const name = suggested ?? input.integrationID;
      const labels = new Set((yield* credentials.list(input.integrationID)).map((item) => item.label));
      const label = Array.from(
        { length: labels.size + 1 },
        (_, index) => index === 0 ? name : `${name} ${index + 1}`,
      ).find((candidate) => !labels.has(candidate)) ?? name;
      return yield* credentials.create({
        integrationID: input.integrationID,
        label,
        value: input.value,
      });
    });

    const scrub = Effect.fnUntraced(function* () {
      const now = yield* Clock.currentTimeMillis;
      const expired = yield* SynchronizedRef.modify(attempts, (current) => {
        const next = new Map(current);
        const closed: Pending[] = [];
        for (const [id, attempt] of current) {
          if (attempt.status === "pending" && !attempt.persisting && attempt.time.expires <= now) {
            closed.push(attempt);
            next.set(id, {
              status: "expired",
              integrationID: attempt.integrationID,
              time: attempt.time,
              removeAt: now + TERMINAL_RETENTION,
            });
          } else if (attempt.status !== "pending" && attempt.removeAt <= now) {
            next.delete(id);
          }
        }
        return [closed, next];
      });
      yield* Effect.forEach(expired, (attempt) => close(attempt.scope), { discard: true });
    });

    const settle = Effect.fnUntraced(function* (
      attemptID: IntegrationSchema.AttemptID,
      exit: Exit.Exit<CredentialSchema.OAuth, unknown>,
    ) {
      const attempt = yield* SynchronizedRef.modify(attempts, (current) => {
        const match = current.get(attemptID);
        if (!match || match.status !== "pending" || match.persisting) return [undefined, current];
        if (Exit.isFailure(exit)) {
          const now = Date.now();
          return [
            match,
            new Map(current).set(attemptID, {
              status: "failed",
              integrationID: match.integrationID,
              message: causeMessage(exit.cause),
              time: match.time,
              removeAt: now + TERMINAL_RETENTION,
            }),
          ];
        }
        return [match, new Map(current).set(attemptID, { ...match, persisting: true })];
      });
      if (!attempt) return;
      if (Exit.isFailure(exit)) {
        yield* close(attempt.scope);
        return;
      }
      const persistence = yield* createCredential({
        integrationID: attempt.integrationID,
        label: attempt.label,
        value: exit.value,
      }).pipe(Effect.asVoid, Effect.exit);
      const now = yield* Clock.currentTimeMillis;
      const terminal: Terminal = Exit.isSuccess(persistence)
        ? { status: "complete", integrationID: attempt.integrationID, time: attempt.time, removeAt: now + TERMINAL_RETENTION }
        : { status: "failed", integrationID: attempt.integrationID, message: causeMessage(persistence.cause), time: attempt.time, removeAt: now + TERMINAL_RETENTION };
      yield* SynchronizedRef.update(attempts, (current) => new Map(current).set(attemptID, terminal));
      yield* close(attempt.scope);
    });

    const connect: Interface["connect"] = (input) =>
      Effect.gen(function* () {
        yield* scrub();
        const implementation = implementations.get(key(input.integrationID, input.methodID));
        if (!implementation) {
          return yield* new AuthorizationError({
            cause: new Error(`OAuth method not found: ${input.integrationID}/${input.methodID}`),
          });
        }
        const answer = input.answer ?? {};
        const invalid = implementation.method.form
          ? Form.validateFields(implementation.method.form) ?? Form.validateAnswer(implementation.method.form, answer)
          : Object.keys(answer).length > 0 ? "OAuth method does not accept a form answer" : undefined;
        if (invalid) {
          return yield* new AuthorizationError({ cause: new Error(invalid) });
        }
        const attemptScope = yield* Scope.fork(parentScope);
        const authorization = yield* authorize(implementation.authorize(answer)).pipe(
          Scope.provide(attemptScope),
          Effect.onExit((exit) => Exit.isFailure(exit) ? Scope.close(attemptScope, exit) : Effect.void),
        );
        const attemptID = IntegrationSchema.AttemptID.create();
        const created = yield* Clock.currentTimeMillis;
        const time = {
          created,
          expires: authorization.expiresAt ?? created + ATTEMPT_LIFETIME,
        };
        yield* SynchronizedRef.update(attempts, (current) => new Map(current).set(attemptID, {
          status: "pending",
          completing: authorization.mode === "auto",
          persisting: false,
          authorization,
          integrationID: input.integrationID,
          methodID: input.methodID,
          label: input.label,
          scope: attemptScope,
          time,
        }));
        if (authorization.mode === "auto") {
          yield* authorization.callback.pipe(
            Effect.exit,
            Effect.flatMap((exit) => settle(attemptID, exit)),
            Effect.forkIn(attemptScope, { startImmediately: true }),
          );
        }
        return new IntegrationSchema.Attempt({
          attemptID,
          url: authorization.url,
          instructions: authorization.instructions,
          mode: authorization.mode,
          ...(authorization.mode === "auto" && authorization.submit ? { paste: true } : {}),
          time,
        });
      });

    const status: Interface["status"] = (input) =>
      Effect.gen(function* () {
        yield* scrub();
        const attempt = (yield* SynchronizedRef.get(attempts)).get(input.attemptID);
        if (!attempt || attempt.integrationID !== input.integrationID)
          return yield* new AttemptNotFoundError(input);
        if (attempt.status === "pending") return { status: "pending", time: attempt.time };
        if (attempt.status === "failed") return {
          status: "failed",
          message: attempt.message ?? "Authorization failed",
          time: attempt.time,
        };
        return { status: attempt.status, time: attempt.time };
      });

    const complete: Interface["complete"] = (input) =>
      Effect.gen(function* () {
        yield* scrub();
        const attempt = yield* SynchronizedRef.modify(attempts, (current) => {
          const match = current.get(input.attemptID);
          if (!match || match.integrationID !== input.integrationID) return [undefined, current];
          if (match.status !== "pending" || match.completing) return [match, current];
          if (match.authorization.mode === "code" && input.code === undefined) return [match, current];
          return [match, new Map(current).set(input.attemptID, { ...match, completing: true })];
        });
        if (!attempt) return yield* new AttemptNotFoundError(input);
        if (attempt.status !== "pending") return;
        if (attempt.authorization.mode === "auto") {
          if (attempt.authorization.submit && input.code !== undefined) {
            yield* authorize(attempt.authorization.submit(input.code));
          }
          return;
        }
        if (attempt.completing) return yield* new AlreadyCompletingError({ attemptID: input.attemptID });
        if (input.code === undefined) return yield* new CodeRequiredError({ attemptID: input.attemptID });
        const exit = yield* authorize(attempt.authorization.callback(input.code)).pipe(Effect.exit);
        yield* settle(input.attemptID, exit);
        if (Exit.isFailure(exit)) return yield* new AuthorizationError({ cause: Cause.squash(exit.cause) });
      });

    const cancel: Interface["cancel"] = (input) =>
      Effect.gen(function* () {
        const attempt = yield* SynchronizedRef.modify(attempts, (current) => {
          const match = current.get(input.attemptID);
          if (!match || match.integrationID !== input.integrationID || match.status !== "pending" || match.persisting)
            return [undefined, current];
          const next = new Map(current);
          next.delete(input.attemptID);
          return [match, next];
        });
        if (attempt) yield* Scope.close(attempt.scope, Exit.void);
      });

    const unregister = (integrationID: IntegrationSchema.ID) =>
      Effect.gen(function* () {
        const current = yield* SynchronizedRef.get(attempts);
        const pending = Array.from(current.entries()).filter(
          ([, attempt]) => attempt.integrationID === integrationID && attempt.status === "pending" && !attempt.persisting,
        );
        yield* Effect.forEach(pending, ([attemptID]) => cancel({ integrationID, attemptID }), { discard: true });
        for (const [methodKey, implementation] of implementations) {
          if (implementation.integrationID === integrationID) implementations.delete(methodKey);
        }
      });

    const refresh: Interface["refresh"] = (input) =>
      Effect.gen(function* () {
        const implementation = implementations.get(key(input.integrationID, input.credential.methodID));
        if (!implementation?.refresh) return input.credential;
        const now = yield* Clock.currentTimeMillis;
        if (!expiring(input.credential, now)) return input.credential;
        const updated = yield* authorize(implementation.refresh(input.credential));
        yield* credentials.update(input.credentialID, { value: updated });
        return updated;
      });

    const revoke: Interface["revoke"] = (input) =>
      Effect.gen(function* () {
        const implementation = implementations.get(key(input.integrationID, input.credential.methodID));
        if (!implementation?.revoke) return;
        yield* authorize(implementation.revoke(input.credential)).pipe(
          Effect.catch((error) => Effect.logWarning("remote sign-out was not confirmed; removing the local credential", {
            integrationID: input.integrationID,
            error,
          })),
        );
      });

    const closeAll = Effect.gen(function* () {
      const current = yield* SynchronizedRef.get(attempts);
      yield* Effect.forEach(
        Array.from(current.entries()).filter(([, attempt]) => attempt.status === "pending" && !attempt.persisting),
        ([attemptID, attempt]) => cancel({ integrationID: attempt.integrationID, attemptID }),
        { discard: true },
      );
    });
    yield* Effect.addFinalizer(() => closeAll);

    return Service.of({
      register: (implementation) => Effect.sync(() => {
        implementations.set(key(implementation.integrationID, implementation.method.id), implementation);
      }),
      unregister,
      connect,
      status,
      complete,
      cancel,
      refresh,
      revoke,
    });
  }),
);

export * as OAuthAttemptRuntime from "./oauth-attempt-runtime.js";
