/**
 * Adapted from OpenCode packages/schema/src/v1/legacy-event.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as LegacyEventV1 from "./legacy-event.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "../event.js"
import { SessionID } from "../session-id.js"
import { SessionV1 } from "./session.js"

export const CommandExecuted = ephemeral({
  type: "command.executed",
  schema: {
    name: Schema.String,
    sessionID: SessionID,
    arguments: Schema.String,
    messageID: SessionV1.MessageID,
  },
})

export const Definitions = inventory(CommandExecuted)
