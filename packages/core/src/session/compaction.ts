/**
 * Adapted from OpenCode packages/core/src/session/compaction.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Coordinates automatic/manual summary checkpoints over the new SessionStore.
 * The production model-stream adapter and background/native compaction remain separate.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, DateTime, Effect, Layer, Schema } from "effect";
import { Event } from "../../../schema/src/event.js";
import { Session } from "../../../schema/src/session.js";
import { SessionEvent } from "../../../schema/src/session-event.js";
import * as SessionMessage from "../../../schema/src/session-message.js";
import { SessionError } from "../../../schema/src/session-error.js";
import type { Model } from "../../../schema/src/model.js";
import type { TokenUsage } from "../../../schema/src/token-usage.js";
import type { Money } from "../../../schema/src/money.js";
import * as Bus from "../bus.js";
import * as Store from "./store.js";
import * as SessionRecentText from "./recent-text.js";
import { calculateCeiling, summaryRoom, type ModelLimit } from "./compaction-policy.js";
import { splitConversation } from "./compaction-transcript.js";
import { buildPrompt, LEGACY_HEADING } from "./compaction-prompt.js";
import * as Token from "../util/token.js";

export type Reason = "auto" | "manual";

export interface SummaryInput {
  readonly sessionID: Session.ID;
  readonly model: Model.Ref;
  readonly system: string;
  readonly transcript: string;
  readonly prompt: string;
  readonly maxTokens: number;
}

export interface SummaryOutput {
  readonly text: string;
  readonly native?: SessionMessage.Native;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly cost?: Money.USD;
  readonly tokens?: TokenUsage.Info;
}

export interface Input {
  readonly sessionID: Session.ID;
  readonly reason: Reason;
  readonly model: Model.Ref;
  readonly limit: ModelLimit & { readonly output: number };
  readonly messages: ReadonlyArray<SessionMessage.Info>;
  readonly system?: string;
  readonly keep?: number;
  readonly estimatedTokens?: number;
  readonly jobs?: boolean;
}

export type Result =
  | { readonly status: "skipped"; readonly reason: "below-threshold" | "empty" | "busy" }
  | { readonly status: "completed"; readonly message: SessionMessage.CompactionCompleted; readonly keepID?: SessionMessage.ID }
  | { readonly status: "failed"; readonly message: SessionMessage.CompactionFailed };

export interface Summarizer {
  readonly summarize: (input: SummaryInput) => Effect.Effect<SummaryOutput, SessionError.Error>;
}

export interface Interface {
  readonly compact: (input: Input) => Effect.Effect<Result>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/SessionCompaction") {}

export const transcript = (messages: ReadonlyArray<SessionMessage.Info>): string =>
  messages
    .flatMap((message) => {
      if (message.type === "compaction" && message.status === "completed") {
        return [
          `[Previous summary]: ${message.summary}`,
          SessionRecentText.kept(message),
        ].filter(Boolean);
      }
      const text = SessionRecentText.messageToText(message);
      return text ? [text] : [];
    })
    .join("\n\n");

const previous = (messages: ReadonlyArray<SessionMessage.Info>) => {
  const first = messages[0];
  return first?.type === "compaction" && first.status === "completed" ? first : undefined;
};

export const make = (dependencies: {
  readonly store: Pick<Store.Interface, "appendMessage" | "recordEvent">;
  readonly bus: Pick<Bus.Interface, "publish">;
  readonly summarizer: Summarizer;
  readonly now?: () => number;
}): Interface => {
  const active = new Set<Session.ID>();
  const now = dependencies.now ?? Date.now;

  const publish = <D extends Event.DurableDefinition>(
    definition: D,
    data: Event.Data<D> & { readonly sessionID: Session.ID },
  ) =>
    Effect.gen(function* () {
      const stored = yield* dependencies.store.recordEvent(definition, data);
      yield* dependencies.bus.publish(definition, data, {
        id: Schema.decodeUnknownSync(Event.ID)(stored.id),
        persisted: true,
      });
    });

  const compact: Interface["compact"] = (input) =>
    Effect.suspend<Result, never, never>(() => {
      if (active.has(input.sessionID)) return Effect.succeed({ status: "skipped", reason: "busy" } as const);
      active.add(input.sessionID);
      const run = Effect.gen(function* () {
        const content = transcript(input.messages);
        if (!content) return { status: "skipped", reason: "empty" } as const;

        const system = input.system ?? "";
        const estimated = input.estimatedTokens ?? Token.estimate(system + "\n" + content);
        const ceiling = calculateCeiling(input.limit);
        if (input.reason === "auto" && estimated < ceiling)
          return { status: "skipped", reason: "below-threshold" } as const;

        const split = splitConversation(input.messages, input.keep ?? 15_000);
        if (!split) return { status: "skipped", reason: "empty" } as const;

        const prior = previous(input.messages);
        const prompt = buildPrompt(
          prior !== undefined,
          prior?.summary.includes(LEGACY_HEADING) ?? false,
          input.jobs ?? false,
        );
        const maxTokens = Math.max(
          1_024,
          Math.min(input.limit.output > 0 ? input.limit.output : 32_000, summaryRoom(input.limit, input.limit.output)),
        );
        const inputID = [...input.messages].reverse().find((message) => message.type === "user")?.id;

        yield* publish(SessionEvent.Compaction.Started, {
          sessionID: input.sessionID,
          reason: input.reason,
          ...(inputID ? { inputID } : {}),
        });

        const outcome = yield* Effect.match(dependencies.summarizer.summarize({
          sessionID: input.sessionID,
          model: input.model,
          system,
          transcript: content,
          prompt,
          maxTokens,
        }), {
          onFailure: (error) => ({ _tag: "Failure" as const, error }),
          onSuccess: (summary) => ({ _tag: "Success" as const, summary }),
        });

        const time = DateTime.makeUnsafe(now());
        if (outcome._tag === "Failure" || !outcome.summary.text.trim()) {
          const error: SessionError.Error = outcome._tag === "Failure"
            ? outcome.error
            : { type: "compaction.failed", message: "Compaction produced no summary" };
          const failed: SessionMessage.CompactionFailed = {
            id: SessionMessage.ID.create(),
            type: "compaction",
            status: "failed",
            reason: input.reason,
            error,
            time: { created: time },
          };
          yield* dependencies.store.appendMessage(input.sessionID, failed);
          yield* publish(SessionEvent.Compaction.Failed, {
            sessionID: input.sessionID,
            reason: input.reason,
            error,
            ...(inputID ? { inputID } : {}),
          });
          return { status: "failed", message: failed } as const;
        }

        const summary = outcome.summary;
        const completed: SessionMessage.CompactionCompleted = {
          id: SessionMessage.ID.create(),
          type: "compaction",
          status: "completed",
          reason: input.reason,
          model: input.model,
          summary: summary.text.trim(),
          ...(summary.native ? { native: summary.native } : {}),
          ...(summary.cost !== undefined ? { cost: summary.cost } : {}),
          ...(summary.tokens ? { tokens: summary.tokens } : {}),
          metadata: {
            ...(split.keepID ? { keepID: split.keepID } : {}),
            ...(summary.metadata ?? {}),
          },
          time: { created: time },
        };
        yield* dependencies.store.appendMessage(input.sessionID, completed);
        yield* publish(SessionEvent.Compaction.Ended, {
          sessionID: input.sessionID,
          reason: input.reason,
          model: input.model,
          ...(summary.native ? { native: summary.native } : {}),
          text: completed.summary,
          ...(summary.cost !== undefined ? { cost: summary.cost } : {}),
          ...(summary.tokens ? { tokens: summary.tokens } : {}),
        });
        return {
          status: "completed",
          message: completed,
          ...(split.keepID ? { keepID: split.keepID } : {}),
        } as const;
      });
      return run.pipe(Effect.ensuring(Effect.sync(() => active.delete(input.sessionID))));
    });

  return { compact };
};

export const layer = (summarizer: Summarizer) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const store = yield* Store.Service;
      const bus = yield* Bus.Service;
      return Service.of(make({ store, bus, summarizer }));
    }),
  );
