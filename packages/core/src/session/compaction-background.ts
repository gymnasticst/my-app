/**
 * Adapted from OpenCode packages/core/src/session/compaction-background.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports durable checkpoint formatting; live background-job collection
 * is intentionally kept with the future Job runtime integration.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Option, Schema } from "effect";
import { Session } from "../../../schema/src/session.js";

const OutstandingItem = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("shell"),
    sessionID: Session.ID,
    shellID: Schema.String,
    command: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("image"),
    sessionID: Session.ID,
    path: Schema.String,
    model: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("video"),
    sessionID: Session.ID,
    path: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("codemode"),
    sessionID: Session.ID,
    jobID: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("subagent"),
    sessionID: Session.ID,
    childSessionID: Session.ID,
    agent: Schema.String,
    description: Schema.String,
  }),
]);
const decode = Schema.decodeUnknownOption(Schema.Array(OutstandingItem));

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const truncate = (value: string, max: number) => {
  const chars = Array.from(value);
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join("")}…`;
};

/** Explains the <background-work> block. */
export const NOTE =
  "<background-work> lists this session's background jobs that were running when this checkpoint was written; each sends a <background-result> when it finishes.";

/** Renders the persisted background-work snapshot from a completed compaction. */
export const format = (message: { readonly metadata?: Record<string, unknown> }) => {
  const items = Option.getOrElse(decode(message.metadata?.background), () => []);
  if (items.length === 0) return "";
  return [
    "<background-work>",
    ...items.map((item) => {
      if (item.kind === "shell") return `- shell (${item.shellID}): ${truncate(clean(item.command), 200)}`;
      if (item.kind === "image") return `- image (${item.model}): ${item.path}`;
      if (item.kind === "video") return `- video (${item.path})`;
      if (item.kind === "codemode") return `- Code Mode script (${item.jobID})`;
      return `- subagent (${item.agent}, sessionID: ${item.childSessionID}): ${clean(item.description)}`;
    }),
    "</background-work>",
  ].join("\n");
};
