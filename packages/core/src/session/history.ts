/**
 * Adapted from OpenCode packages/core/src/session/history.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 *
 * Implements the transcript-facing history boundary over the CodeAgent session
 * store. Native provider-window replay and rich part/blob hydration remain
 * separate parity items because this repository does not yet port OpenCode's
 * canonical AI message package.
 *
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Schema } from "effect";
import type { Model } from "../../../schema/src/model.js";
import type { Session } from "../../../schema/src/session.js";
import type { SessionMessage } from "../../../schema/src/session-message.js";
import * as Store from "./store.js";
import * as SessionRecentText from "./recent-text.js";

export type Boundary = "latest" | "local" | Model.Ref;

/**
 * JSON provider-native transcript window stored on a completed compaction.
 * The full upstream AI Message codec is supplied by @opencode/ai/effect at runtime;
 * this storage boundary validates the array envelope without dropping provider metadata.
 */
export const NativeWindow = Schema.Array(Schema.Unknown);


export interface FirstUserMessage {
  readonly id: SessionMessage.ID;
  readonly text: string;
}

export interface Interface {
  readonly load: (
    sessionID: Session.ID,
    boundary?: Boundary,
  ) => Effect.Effect<SessionMessage.Info[]>;
  readonly preview: (
    sessionID: Session.ID,
    boundary?: Boundary,
  ) => Effect.Effect<SessionMessage.Info[]>;
  readonly synthetics: (sessionID: Session.ID) => Effect.Effect<SessionMessage.Synthetic[]>;
  readonly incompleteAssistants: (
    sessionID: Session.ID,
  ) => Effect.Effect<SessionMessage.Assistant[]>;
  readonly firstUserMessage: (sessionID: Session.ID) => Effect.Effect<FirstUserMessage | undefined>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/SessionHistory") {}

function isCompletedCompaction(message: SessionMessage.Info): message is SessionMessage.CompactionCompleted {
  return message.type === "compaction" && message.status === "completed";
}

function isNativeCompaction(message: SessionMessage.Info): message is SessionMessage.CompactionCompleted & {
  readonly native: { readonly messages: unknown };
} {
  return isCompletedCompaction(message) && message.native?.messages !== undefined;
}

function matchesBoundary(message: SessionMessage.Info, boundary: Boundary): boolean {
  if (!isCompletedCompaction(message)) return false;
  if (boundary === "latest") return true;
  if (!isNativeCompaction(message)) return true;
  if (boundary === "local") return false;
  return message.model?.providerID === boundary.providerID && message.model.id === boundary.id;
}

function fromLatestBoundary(messages: SessionMessage.Info[], boundary: Boundary): SessionMessage.Info[] {
  let start = -1;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message && matchesBoundary(message, boundary)) start = index;
  }
  return start < 0 ? messages : messages.slice(start);
}

const withRecentText = (
  entries: SessionMessage.Info[],
  all: SessionMessage.Info[],
): SessionMessage.Info[] => {
  const first = entries[0];
  const compaction = first;
  if (compaction?.type !== "compaction" || compaction.status !== "completed") return entries;
  const keepID = compaction.metadata?.keepID;
  if (!Schema.is(SessionMessage.ID)(keepID)) return entries;
  const start = all.findIndex((message) => message.id === keepID);
  const end = all.findIndex((message) => message.id === compaction.id);
  if (start < 0 || end <= start) return entries;
  const recent = all
    .slice(start, end)
    .map(SessionRecentText.messageToText)
    .filter(Boolean)
    .join("\n\n");
  return [
    { ...compaction, metadata: { ...compaction.metadata, recent } },
    ...entries.slice(1),
  ];
};

export const make = (store: Store.Interface): Interface => {
  const load: Interface["load"] = (sessionID, boundary = "latest") =>
    Effect.map(store.messages({ sessionID, order: "asc" }), (messages) =>
      withRecentText(fromLatestBoundary(messages, boundary), messages),
    );

  const preview: Interface["preview"] = (sessionID, boundary = "latest") =>
    Effect.map(load(sessionID, boundary), (messages) => {
      const unsettled = messages.findIndex(
        (message) => message.type === "assistant" && message.time.completed === undefined,
      );
      return unsettled < 0 ? messages : messages.slice(0, unsettled);
    });

  const synthetics: Interface["synthetics"] = (sessionID) =>
    Effect.map(load(sessionID, "latest"), (messages) =>
      messages.filter((message): message is SessionMessage.Synthetic => message.type === "synthetic"),
    );

  const incompleteAssistants: Interface["incompleteAssistants"] = (sessionID) =>
    Effect.map(load(sessionID, "latest"), (messages) =>
      messages.filter(
        (message): message is SessionMessage.Assistant =>
          message.type === "assistant" && message.time.completed === undefined,
      ),
    );

  const firstUserMessage: Interface["firstUserMessage"] = (sessionID) =>
    Effect.map(store.messages({ sessionID, order: "asc" }), (messages) => {
      const message = messages.find((item): item is SessionMessage.User => item.type === "user");
      return message ? { id: message.id, text: message.text } : undefined;
    });

  return { load, preview, synthetics, incompleteAssistants, firstUserMessage };
};

export const layer = () =>
  Layer.provide(
    Layer.effect(
      Service,
      Effect.gen(function* () {
        const store = yield* Store.Service;
        return Service.of(make(store));
      }),
    ),
    Store.layer(),
  );
