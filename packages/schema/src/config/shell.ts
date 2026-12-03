/**
 * Adapted from OpenCode packages/schema/src/config/shell.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as ConfigShell from "./shell.js"

import { Schema } from "effect"

export const Option = Schema.Struct({
  path: Schema.String,
  name: Schema.String,
  acceptable: Schema.Boolean,
}).annotate({ identifier: "ConfigShell.Option" })
export interface Option extends Schema.Schema.Type<typeof Option> {}
