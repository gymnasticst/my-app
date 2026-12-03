/**
 * Adapted from OpenCode packages/schema/src/lsp-event.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as LspEvent from "./lsp-event.js"

import { Event } from "./event.js"

export const Updated = Event.ephemeral({ type: "lsp.updated", schema: {} })

export const Definitions = Event.inventory(Updated)
