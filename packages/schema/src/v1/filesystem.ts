/**
 * Adapted from OpenCode packages/schema/src/v1/filesystem.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as FileSystemV1 from "./filesystem.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "../event.js"

const Edited = ephemeral({
  type: "file.edited",
  schema: { file: Schema.String },
})

export const Event = { Edited, Definitions: inventory(Edited) }
