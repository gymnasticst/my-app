/**
 * Adapted from OpenCode packages/core/src/session/model-request.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports output-window fitting and canonical base transcript assembly.
 * Tool snapshots, media budgeting and request execution are separate follow-up slices.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import type { Model as ModelSchema } from "../../../../schema/src/model.js";
import type { SessionMessage } from "../../../../schema/src/session-message.js";
import type { AIRuntime } from "../../ai-runtime.js";
import * as SessionToLLMMessage from "./to-llm-message.js";

const OUTPUT_TOKEN_FALLBACK = 32_000;
const OUTPUT_TOKEN_MAX = 256_000;
const ESTIMATE_ERROR = 0.15;
const OUTPUT_TOKEN_MIN = 1_024;

export interface InputTokens {
  readonly measured: number;
  readonly estimated: number;
}

export interface ModelLimit {
  readonly context: number;
  readonly output: number;
}

/** Fits the model's requested output into the remaining context window. */
export const outputLimit = (
  limit: ModelLimit,
  inputTokens?: InputTokens,
  headroom = 0,
) => {
  const requested = Math.min(limit.output > 0 ? limit.output : OUTPUT_TOKEN_FALLBACK, OUTPUT_TOKEN_MAX);
  if (inputTokens === undefined || limit.context <= 0) return requested;
  const room =
    Math.floor(limit.context * (1 - headroom)) -
    inputTokens.measured -
    Math.ceil(inputTokens.estimated * (1 + ESTIMATE_ERROR));
  return Math.min(requested, Math.max(OUTPUT_TOKEN_MIN, room));
};

export interface SystemPart {
  readonly text: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

export interface BaseTranscriptInput {
  readonly agent: { readonly system?: string };
  readonly model: {
    readonly ref: ModelSchema.Ref;
    readonly provider: string;
    readonly route?: { readonly providerMetadataKey?: string };
  };
  readonly toolNames: ReadonlyArray<string>;
  readonly initial: ReadonlyArray<unknown>;
  readonly messages: ReadonlyArray<SessionMessage.Info>;
  readonly systemPrompt: (toolNames: ReadonlyArray<string>) => string;
  readonly joinInstructions: (initial: ReadonlyArray<unknown>) => string;
}

/** Builds the canonical system and history transcript for one resolved session model. */
export const baseTranscript = (api: AIRuntime.EffectAPI, input: BaseTranscriptInput) => {
  const providerMetadataKey = input.model.route?.providerMetadataKey ?? input.model.provider;
  const system = [
    api.SystemPart.make(
      input.agent.system ? input.agent.system : input.systemPrompt(input.toolNames),
    ) as SystemPart,
    {
      ...(api.SystemPart.make(input.joinInstructions(input.initial)) as SystemPart),
      metadata: { experimental: { instructions: input.initial } },
    },
  ].filter((part) => part.text.length > 0);
  const messages = input.messages.flatMap((message) =>
    SessionToLLMMessage.toLLMMessages(api, [message], input.model.ref, providerMetadataKey).map((item) => {
      const translated = item as { readonly id?: string; readonly [key: string]: unknown };
      return message.metadata === undefined || translated.id !== message.id
        ? item
        : { ...translated, metadata: message.metadata };
    }),
  );
  return { providerMetadataKey, system, messages };
};

export * as SessionModelRequest from "./model-request.js";
