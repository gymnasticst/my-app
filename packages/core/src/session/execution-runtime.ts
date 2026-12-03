/**
 * Composes the OpenCode run coordinator with durable session execution state.
 * The provider/agent runner remains injected as the drain implementation.
 */
import { Cause, Effect, Exit, Scope } from "effect";
import { SessionError } from "../../../schema/src/session-error.js";
import { Session } from "../../../schema/src/session.js";
import type { ExecutionClaim, Interface as SessionStore } from "./store.js";
import { make as makeCoordinator, type Coordinator } from "./run-coordinator.js";
import type { Promotable } from "./inbox.js";

const failureFromCause = (cause: unknown): SessionError.Error | undefined => {
  if (!cause || typeof cause !== "object") return undefined;
  const tagged = cause as { readonly _tag?: string; readonly error?: unknown; readonly left?: unknown; readonly right?: unknown };
  if (tagged._tag === "Fail") return tagged.error as SessionError.Error;
  if (tagged._tag === "Sequential" || tagged._tag === "Parallel") {
    return failureFromCause(tagged.left) ?? failureFromCause(tagged.right);
  }
  return undefined;
};

export type InterruptReason = "user" | "shutdown" | "superseded" | "inactivity";

export interface Runtime extends Coordinator<Session.ID, SessionError.Error, InterruptReason> {
  /** Run all claims retained by the previous process and settle them durably. */
  readonly resume: Effect.Effect<number, SessionError.Error>;
  /** Inspect claims without starting them, for startup diagnostics and policy. */
  readonly claims: Effect.Effect<ExecutionClaim[]>;
}

/**
 * Creates the session execution runtime. Each coordinator lifecycle transition
 * is committed through SessionStore before the corresponding run can proceed.
 */
export const make = (options: {
  readonly store: SessionStore;
  readonly drain: (
    sessionID: Session.ID,
    force: boolean,
    scope: Promotable,
  ) => Effect.Effect<void, SessionError.Error>;
}): Effect.Effect<Runtime, never, Scope.Scope> =>
  Effect.gen(function* () {
    const coordinator = yield* makeCoordinator<Session.ID, SessionError.Error, InterruptReason>({
      drain: options.drain,
      started: (sessionID) =>
        Effect.flatMap(options.store.startExecution(sessionID), (session) =>
          session ? Effect.void : Effect.die(new Error("Cannot start execution for missing session: " + sessionID)),
        ),
      settled: (sessionID, exit, reason) => {
        if (reason !== undefined) return Effect.asVoid(options.store.interruptExecution(sessionID, reason));
        if (exit._tag === "Success") return Effect.asVoid(options.store.succeedExecution(sessionID));
        const failure = failureFromCause(exit.cause);
        if (failure) return Effect.asVoid(options.store.failExecution(sessionID, failure));
        if (Cause.hasInterruptsOnly(exit.cause)) {
          return Effect.asVoid(options.store.interruptExecution(sessionID, "user"));
        }
        return Effect.asVoid(options.store.failExecution(sessionID, {
          type: "UnknownError",
          message: Cause.pretty(exit.cause),
        }));
      },
    });

    const claims = options.store.listExecutionClaims();
    const resume = Effect.gen(function* () {
      const pending = yield* claims;
      // Capture each exit so one failed session cannot interrupt recovery of
      // unrelated sessions. Every claim gets a terminal durable transition.
      const exits = yield* Effect.all(
        pending.map((claim) => Effect.exit(coordinator.run(claim.sessionID))),
        { concurrency: "unbounded" },
      );
      const failed = exits.find(Exit.isFailure);
      if (failed) return yield* Effect.failCause(failed.cause);
      return pending.length;
    });

    return { ...coordinator, claims, resume };
  });
