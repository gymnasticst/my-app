/**
 * Adapted from OpenCode packages/core/src/session/compaction-subagents.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports checkpoint decoding and formatting; child-session collection
 * requires the not-yet-ported Job and SessionBackground services.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Option, Schema } from "effect";
import { optional } from "../../../schema/src/schema.js";
import { Session } from "../../../schema/src/session.js";

const Entry = Schema.Struct({
  id: Session.ID,
  agent: Schema.String.pipe(optional),
  title: Schema.String.pipe(optional),
  status: Schema.Literals(["running", "idle"]),
});
const decode = Schema.decodeUnknownOption(Schema.Array(Entry));

/** Explains the <subagents> block. */
export const NOTE =
  "<subagents> lists this session's direct subagent sessions, with their status when this checkpoint was written; a subagent whose own background work is still going counts as running.";

/** Renders the persisted direct-child snapshot from a completed compaction. */
export const format = (message: { readonly metadata?: Record<string, unknown> }) => {
  const entries = Option.getOrElse(decode(message.metadata?.subagents), () => []);
  if (entries.length === 0) return "";
  return [
    "<subagents>",
    ...entries.map((entry) => {
      const details = [entry.agent, entry.status].filter(Boolean).join(", ");
      const head = `- ${entry.id} (${details})`;
      return entry.title ? `${head}: ${entry.title}` : head;
    }),
    "</subagents>",
  ].join("\n");
};
