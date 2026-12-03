/**
 * OpenCode-compatible session runner contract and continuation semantics.
 * Upstream: anomalyco/opencode packages/core/src/session/runner/index.ts
 * Revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as SessionRunner from "./index.js";

import { Context, Data, Effect } from "effect";
import { Session } from "../../../../schema/src/session.js";
import { SessionError } from "../../../../schema/src/session-error.js";
import type { Promotable, Reach } from "../inbox.js";

/** Runner failures are normalized to the durable OpenCode session error contract. */
export type RunError = SessionError.Error;

/**
 * Where a drain resumes:
 * - Fresh starts a new turn (a forced run may execute without inbox input).
 * - Continue resumes the current model/tool step.
 * - BetweenTurns has finished a step and is checking for the next eligible turn.
 */
export type Position =
  | { readonly _tag: "Fresh"; readonly forced: boolean }
  | { readonly _tag: "Continue"; readonly step: number }
  | { readonly _tag: "BetweenTurns" };

export type DrainResult = Data.TaggedEnum<{
  Complete: {};
  Moved: { readonly at: Position };
  Reloaded: { readonly at: Position };
}>;
export const DrainResult = Data.taggedEnum<DrainResult>();

/**
 * A mid-turn continuation must never consume a queued next-turn prompt.
 * A turn-entry boundary may consume a queued control, while a fresh or
 * between-turn input boundary may also promote the queue head.
 */
export const reach = (at: Position, entering: boolean, promotable: Promotable): Reach => {
  if (at._tag === "Continue") return entering ? "control" : "steer";
  return promotable === "steer" ? "control" : "input";
};

/** Runs one local continuation from durable session history. */
export interface Interface {
  readonly drain: (input: {
    readonly sessionID: Session.ID;
    readonly at?: Position;
    readonly promotable?: Promotable;
    readonly interruption?: () => "user" | "shutdown" | undefined;
  }) => Effect.Effect<DrainResult, RunError>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/SessionRunner") {}
