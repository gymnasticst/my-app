/**
 * Adapted from OpenCode packages/core/src/session/model-request.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports output-window fitting and canonical base transcript assembly.
 * Tool snapshots, media budgeting and request execution are separate follow-up slices.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import type { Model as ModelSchema } from "../../../schema/src/model.js";
import type { SessionMessage } from "../../../schema/src/session-message.js";
import type { AIRuntime } from "../ai-runtime.js";
import * as SessionToLLMMessage from "./runner/to-llm-message.js";

const OUTPUT_TOKEN_FALLBACK = 32_000;
const OUTPUT_TOKEN_MAX = 256_000;
const ESTIMATE_ERROR = 0.15;
const OUTPUT_TOKEN_MIN = 1_024;

const IMAGE_BYTES_TRIGGER = 25 * 1024 * 1024;
const IMAGE_BYTES_TARGET = 15 * 1024 * 1024;
export const IMAGE_REMOVED =
  "[This image was removed to reduce the request size and is no longer visible. Do not make claims about its contents from memory. If needed, retrieve it again with an available tool or ask the user to attach it again.]";

interface MediaAsset {
  readonly source: {
    readonly type: string;
    readonly data?: unknown;
    readonly url?: unknown;
    readonly uri?: unknown;
  };
}
interface MediaPart {
  readonly type: "media";
  readonly media: { readonly mediaType: string } & MediaAsset;
  readonly filename?: string;
}
interface ToolResultPart {
  readonly type: "tool-result";
  readonly result: {
    readonly type: string;
    readonly value?: unknown;
    readonly [key: string]: unknown;
  };
}
interface LLMMessage {
  readonly role: string;
  readonly content: ReadonlyArray<unknown>;
  readonly [key: string]: unknown;
}

const mimeToModality = (mime: string) => {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (mime === "application/pdf") return "pdf";
};

const XAI_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

const unsupportedMedia = (
  mime: string,
  name: string | undefined,
  capabilities: ModelSchema.Capabilities,
  provider: string | undefined,
) => {
  const modality = mimeToModality(mime);
  if (!modality) return;
  const unsupported = !capabilities.input.some((item) => item.startsWith(modality))
    ? modality
    : provider === "xai" && modality === "image" && !XAI_IMAGE_MIMES.has(mime.toLowerCase())
      ? mime
      : undefined;
  if (!unsupported) return;
  return `ERROR: Cannot read ${name ? `"${name}"` : modality} (this model does not support ${unsupported} input). Inform the user.`;
};

const mediaBytes = (media: MediaAsset) => {
  const source = media.source;
  if (source.type === "base64" && typeof source.data === "string") return source.data.length;
  if (
    source.type === "bytes" &&
    typeof source.data === "object" &&
    source.data !== null &&
    "byteLength" in source.data &&
    typeof source.data.byteLength === "number"
  )
    return Math.ceil(source.data.byteLength / 3) * 4;
  return 0;
};

const sameParts = (next: ReadonlyArray<unknown>, previous: ReadonlyArray<unknown>) =>
  next.every((part, index) => part === previous[index]);

const replaceMedia = (
  api: AIRuntime.EffectAPI,
  messages: ReadonlyArray<LLMMessage>,
  replace: (media: { readonly mime: string; readonly name: string | undefined; readonly bytes: () => number }) => string | undefined,
) => {
  const media = (part: MediaPart) => {
    const text = replace({
      mime: part.media.mediaType,
      name: part.filename,
      bytes: () => mediaBytes(part.media),
    });
    return text === undefined ? part : api.TextPart.make(text);
  };
  const toolResult = (part: ToolResultPart) => {
    if (part.result.type !== "content" || !Array.isArray(part.result.value)) return part;
    const result = part.result;
    const resultValue = result.value as ReadonlyArray<Record<string, unknown>>;
    const value = resultValue.map((item) => {
      if (item.type !== "file") return item;
      const text = replace({
        mime: String(item.mime),
        name: typeof item.name === "string" ? item.name : undefined,
        bytes: () => typeof item.uri === "string" ? item.uri.length : 0,
      });
      return text === undefined ? item : { type: "text", text };
    });
    return sameParts(value, resultValue)
      ? part
      : api.ToolResultPart.make({ ...part, result: { ...result, value } }) as ToolResultPart;
  };
  return messages.map((message) => {
    switch (message.role) {
      case "system":
        return message;
      case "user": {
        const content = message.content.map((part) =>
          (part as { type?: string }).type === "media" ? media(part as MediaPart) : part,
        );
        return sameParts(content, message.content)
          ? message
          : api.Message.make({ ...message, content }) as LLMMessage;
      }
      case "assistant": {
        const content = message.content.map((part) => {
          const value = part as { type?: string };
          if (value.type === "media") return media(part as MediaPart);
          return value.type === "tool-result" ? toolResult(part as ToolResultPart) : part;
        });
        return sameParts(content, message.content)
          ? message
          : api.Message.make({ ...message, content }) as LLMMessage;
      }
      case "tool": {
        const content = message.content.map((part) => toolResult(part as ToolResultPart));
        return sameParts(content, message.content)
          ? message
          : api.Message.make({ ...message, content }) as LLMMessage;
      }
      default:
        return message;
    }
  }) as ReadonlyArray<LLMMessage>;
};

/** Replaces media the selected model cannot consume with an explicit user-visible explanation. */
export const unsupportedParts = (
  api: AIRuntime.EffectAPI,
  messages: ReadonlyArray<LLMMessage>,
  capabilities: ModelSchema.Capabilities,
  provider?: string,
) =>
  replaceMedia(api, messages, (media) =>
    unsupportedMedia(media.mime, media.name, capabilities, provider),
  );

/** Bounds inline image payloads while preserving a stable prefix for provider prompt caching. */
export const boundImages = (
  api: AIRuntime.EffectAPI,
  messages: ReadonlyArray<LLMMessage>,
) => {
  const isImage = (mime: string) => mime.toLowerCase().startsWith("image/");
  const sizes = messages.flatMap((message) =>
    message.content.flatMap((part) => {
      const value = part as { type?: string; media?: MediaPart["media"]; result?: ToolResultPart["result"] };
      if (value.type === "media" && value.media && isImage(value.media.mediaType))
        return [mediaBytes(value.media)];
      if (
        value.type !== "tool-result" ||
        !value.result ||
        value.result.type !== "content" ||
        !Array.isArray(value.result.value)
      ) return [];
      return (value.result.value as ReadonlyArray<Record<string, unknown>>).flatMap((item) =>
        item.type === "file" && typeof item.mime === "string" && isImage(item.mime)
          ? [typeof item.uri === "string" ? item.uri.length : 0]
          : [],
      );
    }),
  );
  let cut = 0;
  let kept = 0;
  for (const size of sizes) {
    kept += size;
    if (kept <= IMAGE_BYTES_TRIGGER) continue;
    while (kept > IMAGE_BYTES_TARGET) kept -= sizes[cut++]!;
  }
  if (cut === 0) return messages;
  let index = 0;
  return replaceMedia(api, messages, (media) => {
    if (!isImage(media.mime)) return;
    return index++ < cut ? IMAGE_REMOVED : undefined;
  });
};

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
