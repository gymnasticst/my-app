/**
 * Adapted from OpenCode packages/schema/src/integration-id.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Schema } from "effect"

export const IntegrationID = Schema.String.pipe(
  Schema.brand("Integration.ID"),
  Schema.annotate({ identifier: "Integration.ID" }),
)
export type IntegrationID = typeof IntegrationID.Type

export const IntegrationMethodID = Schema.String.pipe(
  Schema.brand("Integration.MethodID"),
  Schema.annotate({ identifier: "Integration.MethodID" }),
)
export type IntegrationMethodID = typeof IntegrationMethodID.Type
