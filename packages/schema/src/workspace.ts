/**
 * Adapted from OpenCode packages/schema/src/workspace.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as Workspace from "./workspace.js"

import { Schema } from "effect"
import { WorkspaceEvent } from "./workspace-event.js"
import { WorkspaceID } from "./workspace-id.js"

export const ID = WorkspaceID
export type ID = WorkspaceID

export const DestroyResult = Schema.Struct({
  destroyed: Schema.Boolean.annotate({
    description: "True when this request transitioned the workspace from existing to destroyed.",
  }),
}).annotate({
  identifier: "WorkspaceDestroyResult",
  description: "Reports whether this request destroyed an existing workspace.",
})
export interface DestroyResult extends Schema.Schema.Type<typeof DestroyResult> {}

export const Event = WorkspaceEvent
