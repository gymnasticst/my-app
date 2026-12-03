/**
 * Adapted from OpenCode packages/schema/src/location-event.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as LocationEvent from "./location-event.js"

import { ephemeral, inventory } from "./event.js"

/** The location's cached services were shut down; clients must revalidate its reads. */
export const Shutdown = ephemeral({ type: "location.shutdown", schema: {} })

export const Definitions = inventory(Shutdown)
