/**
 * Adapted from OpenCode packages/core/src/model-retry.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Provider error classification is injected from the runtime-loaded @opencode/ai/effect
 * package so the package boundary stays isolated and version-pinned.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as ModelRetry from "./model-retry.js";

import { Clock, Duration, Effect, Pull, Schedule } from "effect";

/** Structural view of the pinned AI runtime error; no static import crosses the npm package boundary. */
export interface AIError {
  readonly reason: {
    readonly _tag: string;
    readonly retryAfterMs?: number;
    readonly http?: { readonly status?: number };
    readonly code?: string;
    readonly delivery?: string;
  };
  readonly retryHint?: boolean;
}

interface Input {
  readonly cause: AIError;
  readonly retry: boolean;
}

export interface Decision {
  readonly retry: boolean;
  readonly attempt: number;
  readonly delay: number;
}

/** Bound provider-requested delays so a malformed Retry-After cannot stall a call for hours. */
const RETRY_AFTER_MAX = Duration.toMillis("15 minutes");

export const retryAfter = (input: Input): number | undefined => {
  const reason = input.cause.reason;
  if (reason._tag !== "RateLimit" && reason._tag !== "ProviderInternal") return undefined;
  if (reason.retryAfterMs === undefined) return undefined;
  return Math.min(Math.max(0, reason.retryAfterMs), RETRY_AFTER_MAX);
};

// Exponential from 2s capped at 10s per gap, for 10 retries: 2, 4, 8, then 10 × 7.
// The max schedule bounds retry count while the min schedule caps each gap.
const schedule = Schedule.max([
  Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("10 seconds")]),
  Schedule.recurs(10),
]).pipe(
  Schedule.jittered,
  Schedule.setInputType<Input>(),
  Schedule.modifyDelay(({ input, duration: delay }) => {
    const minimum = retryAfter(input);
    const duration = minimum === undefined ? delay : Duration.max(delay, Duration.millis(minimum));
    return Effect.succeed(Duration.millis(Math.ceil(Duration.toMillis(duration))));
  }),
);

// Network-path failures use a separate one-hour budget: a missing route or interface usually
// outlasts the general retry window. Connection-refused is excluded because a host answered.
const UNREACHABLE_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN"]);
export const UNREACHABLE_WINDOW = Duration.hours(1);
const UNREACHABLE_GAP_MAX = 30_000;

export const isUnreachable = (error: AIError): boolean =>
  error.reason._tag === "Transport" &&
  error.reason.code !== undefined &&
  UNREACHABLE_CODES.has(error.reason.code);

const unreachableSchedule = Schedule.max([
  Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced(Duration.millis(UNREACHABLE_GAP_MAX))]),
  Schedule.during(UNREACHABLE_WINDOW),
]).pipe(
  Schedule.jittered,
  Schedule.setInputType<Input>(),
  // Jitter may increase a capped delay, so cap it again after jitter.
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.millis(Math.min(Math.ceil(Duration.toMillis(duration)), UNREACHABLE_GAP_MAX))),
  ),
);

const MAX_TIMEOUT_RETRIES = 3;

/** Stateful provider retry policy. Returns undefined when the schedule is exhausted. */
export const policy = (isRetryable: (error: AIError) => boolean) =>
  Effect.gen(function* () {
    const step = yield* Schedule.toStep(schedule);
    const unreachable = yield* Schedule.toStep(unreachableSchedule);
    let attempt = 1;
    let timeouts = 0;
    return (input: Input) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const next = yield* (input.retry && isUnreachable(input.cause) ? unreachable : step)(now, input).pipe(
          Pull.catchDone(() => Effect.succeed(undefined)),
        );
        if (!next) return undefined;
        const [, duration] = next;
        attempt++;
        if (input.cause.reason._tag === "Transport" && input.cause.reason.code === "Timeout") timeouts++;
        return {
          attempt,
          delay: Math.ceil(Duration.toMillis(duration)),
          retry: input.retry && timeouts <= MAX_TIMEOUT_RETRIES,
        } satisfies Decision;
      });
  });

/** Retry a buffered model call from scratch; failed attempts never contribute to its output. */
export const retry = <A, R>(
  effect: Effect.Effect<A, AIError, R>,
  isRetryable: (error: AIError) => boolean,
) =>
  Effect.gen(function* () {
    const decide = yield* policy(isRetryable);
    while (true) {
      const result = yield* Effect.result(effect);
      if (result._tag === "Success") return result.success;
      const decision = yield* decide({ cause: result.failure, retry: isRetryable(result.failure) });
      if (!decision?.retry) return yield* Effect.fail(result.failure);
      yield* Effect.sleep(Duration.millis(decision.delay));
    }
  });

const ONE_SHOT_RETRIES = 3;
const NOT_SENT_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

/** Whether a stateless request clearly failed before the provider could run it. */
export const notRun = (error: AIError): boolean => {
  if (error.retryHint !== undefined) return error.retryHint;
  const reason = error.reason;
  if (reason._tag === "RateLimit") return true;
  if (reason._tag === "ProviderInternal") return reason.http?.status === 503 || reason.http?.status === 529;
  if (reason._tag === "Transport")
    return reason.delivery === "not-sent" || (reason.code !== undefined && NOT_SENT_CODES.has(reason.code));
  return false;
};

/** Retry a one-shot call only when the provider clearly did not run it. */
export const retryOneShot = <A, R>(
  effect: Effect.Effect<A, AIError, R>,
  isRetryable: (error: AIError) => boolean,
) =>
  Effect.gen(function* () {
    const decide = yield* policy(isRetryable);
    let retries = 0;
    while (true) {
      const result = yield* Effect.result(effect);
      if (result._tag === "Success") return result.success;
      const decision = yield* decide({ cause: result.failure, retry: notRun(result.failure) });
      if (!decision?.retry || retries++ >= ONE_SHOT_RETRIES) return yield* Effect.fail(result.failure);
      yield* Effect.sleep(Duration.millis(decision.delay));
    }
  });
