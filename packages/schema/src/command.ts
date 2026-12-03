/**
 * Adapted from OpenCode packages/schema/src/command.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as Command from "./command.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { optional } from "./schema.js"

const Updated = ephemeral({ type: "command.updated", schema: {} })

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  name: Schema.String,
  description: Schema.String.pipe(optional),
}).annotate({ identifier: "Command.Info" })

export const Event = {
  Updated,
  Definitions: inventory(Updated),
}
