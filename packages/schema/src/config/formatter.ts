/**
 * Adapted from OpenCode packages/schema/src/config/formatter.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as ConfigFormatter from "./formatter.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

export class Entry extends Schema.Class<Entry>("Config.Formatter.Entry")({
  disabled: Schema.Boolean.pipe(optional),
  command: Schema.String.pipe(Schema.Array, optional),
  environment: Schema.Record(Schema.String, Schema.String).pipe(optional),
  extensions: Schema.String.pipe(Schema.Array, optional),
}) {}

export const Info = Schema.Union([Schema.Boolean, Schema.Record(Schema.String, Entry)])
