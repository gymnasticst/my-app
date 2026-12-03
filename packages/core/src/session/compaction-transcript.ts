/**
 * Adapted from OpenCode packages/core/src/session/compaction.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Selects the message boundary retained verbatim beside a summary checkpoint.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import type { SessionMessage } from "../../../schema/src/session-message.js";
import * as SessionRecentText from "./recent-text.js";
import { recentStart } from "./compaction-policy.js";
import * as Token from "../util/token.js";

const previousCompaction = (messages: readonly SessionMessage.Info[]) => {
  const first = messages[0];
  return first?.type === "compaction" && first.status === "completed" ? first : undefined;
};

/**
 * Returns the first message kept verbatim beside a summary. The summary covers
 * the full current history; this ID lets history reconstruct the retained tail
 * without copying stale text into the checkpoint.
 */
export const splitConversation = (
  messages: readonly SessionMessage.Info[],
  keep: number,
): { readonly keepID: SessionMessage.ID | undefined } | undefined => {
  const entries = messages.flatMap((message) => {
    const text = SessionRecentText.messageToText(message);
    return text ? [{ message, text }] : [];
  });
  if (entries.length === 0) return undefined;

  const previous = previousCompaction(messages);
  const latestUser = entries.findLastIndex((entry) => entry.message.type === "user");
  const start = recentStart(
    entries,
    keep,
    latestUser,
    previous !== undefined && SessionRecentText.kept(previous).length > 0,
    Token.estimate,
  );
  return { keepID: entries[start]?.message.id };
};
