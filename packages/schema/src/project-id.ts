/**
 * Adapted from OpenCode packages/schema/src/project-id.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Schema } from "effect"
import { statics } from "./schema.js"

export const ProjectID = Schema.String.pipe(
  Schema.brand("Project.ID"),
  Schema.annotate({ identifier: "Project.ID" }),
  statics((schema) => ({ global: schema.make("global") })),
)
export type ProjectID = typeof ProjectID.Type
