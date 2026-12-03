/**
 * Adapted from OpenCode packages/core/src/session/schema.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as SessionSchema from "../../../schema/src/session.js"

import { Session } from "../../../schema/src/session.js"

export const ID = Session.ID
export type ID = typeof ID.Type

export const Info = Session.Info
export type Info = Session.Info
