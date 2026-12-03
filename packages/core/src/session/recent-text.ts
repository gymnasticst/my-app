/**
 * Adapted from OpenCode packages/core/src/session/recent-text.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import type { SessionMessage } from "../../../schema/src/session-message.js";

/** The verbatim recent-context section retained by a completed summary compaction. */
export const kept = (message: SessionMessage.CompactionCompleted) =>
  typeof message.metadata?.recent === "string" ? message.metadata.recent : "";
