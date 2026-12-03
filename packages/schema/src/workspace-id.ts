/**
 * Adapted from OpenCode packages/schema/src/workspace-id.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Schema } from "effect"
import { ascending } from "./identifier.js"
import { statics } from "./schema.js"

export const WorkspaceID = Schema.String.check(Schema.isPattern(/^wrk_[A-Za-z0-9_-]+$/u)).pipe(
  Schema.brand("Workspace.ID"),
  Schema.annotate({ identifier: "Workspace.ID" }),
  statics((schema) => {
    const create = () => schema.make("wrk_" + ascending())
    return {
      ascending: (id?: string) => {
        if (!id) return create()
        return schema.make(id)
      },
      create,
    }
  }),
)
export type WorkspaceID = typeof WorkspaceID.Type
