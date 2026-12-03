/**
 * Adapted from OpenCode packages/core/src/session/runner/retry.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Persists scheduled retry decisions as durable session events and exposes the
 * session retry hook before a delay is accepted.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as SessionRunnerRetry from "./retry.js";

import { Clock, Duration, Effect } from "effect";
import type { Agent } from "../../../../schema/src/agent.js";
import type { Model } from "../../../../schema/src/model.js";
import type { Session } from "../../../../schema/src/session.js";
import type { SessionError } from "../../../../schema/src/session-error.js";
import type { SessionMessage } from "../../../../schema/src/session-message.js";
import type * as Bus from "../../bus.js";
import { SessionEvent } from "../event.js";
import * as ModelRetry from "../../model-retry.js";

export type Decision = { readonly retry: true; readonly attempt: number; readonly delay: number } | { readonly retry: false };

export interface RetryHookEvent {
  readonly sessionID: Session.ID;
  readonly agent: Agent.ID;
  readonly model: Model.Ref;
  readonly error: SessionError.Error;
  readonly attempt: number;
  decision: { retry: true; delay: number } | { retry: false };
}

export interface Input {
  readonly cause: ModelRetry.AIError;
  readonly error: SessionError.Error;
  readonly agent: Agent.ID;
  readonly model: Model.Ref;
  readonly hook: (event: RetryHookEvent) => Effect.Effect<void>;
  readonly retry: boolean;
}

/** Applies the provider retry schedule, then lets the session hook accept or reject it. */
export const policy = (
  sessionID: Session.ID,
  isRetryable: (error: ModelRetry.AIError) => boolean,
) =>
  Effect.gen(function* () {
    const decide = yield* ModelRetry.policy(isRetryable);
    return (input: Input): Effect.Effect<Decision> =>
      Effect.gen(function* () {
        const next = yield* decide(input);
        if (!next) return { retry: false } as const;
        const event: RetryHookEvent = {
          sessionID,
          agent: input.agent,
          model: input.model,
          error: input.error,
          attempt: next.attempt,
          decision: next.retry ? { retry: true, delay: next.delay } : { retry: false },
        };
        yield* input.hook(event);
        if (!event.decision.retry) return event.decision;
        const normalized =
          Number.isFinite(event.decision.delay) && event.decision.delay >= 0
            ? Math.ceil(event.decision.delay)
            : next.delay;
        return { retry: true, attempt: next.attempt, delay: normalized };
      });
  });

/** Creates the session-scoped retry policy and durable retry scheduling action. */
export const make = (
  bus: Pick<Bus.Interface, "publish">,
  sessionID: Session.ID,
  isRetryable: (error: ModelRetry.AIError) => boolean,
) =>
  Effect.gen(function* () {
    const decide = yield* policy(sessionID, isRetryable);
    const wait = (input: {
      readonly decision: Extract<Decision, { readonly retry: true }>;
      readonly assistantMessageID: SessionMessage.ID;
      readonly error: SessionError.Error;
    }) =>
      Effect.gen(function* () {
        const scheduled = yield* Clock.currentTimeMillis;
        yield* bus.publish(SessionEvent.RetryScheduled, {
          sessionID,
          assistantMessageID: input.assistantMessageID,
          attempt: input.decision.attempt,
          at: scheduled + input.decision.delay,
          error: input.error,
        });
        const remaining = Math.max(0, scheduled + input.decision.delay - (yield* Clock.currentTimeMillis));
        yield* Effect.sleep(Duration.millis(remaining));
      });
    return { decide, wait };
  });
