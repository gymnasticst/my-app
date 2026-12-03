/**
 * Adapted from OpenCode packages/core/src/permission.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Permission settlement errors are shared by the new Tool Runtime boundary.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as PermissionError from "./error.js";

import { Schema } from "effect";
import { Permission } from "../../../schema/src/permission.js";

export class DeclinedError extends Schema.TaggedError<DeclinedError>()("Permission.DeclinedError", {}) {}

export class CorrectedError extends Schema.TaggedError<CorrectedError>()("Permission.CorrectedError", {
  feedback: Schema.String,
}) {
  override get message() {
    return this.feedback;
  }
}

export class BlockedError extends Schema.TaggedError<BlockedError>()("Permission.BlockedError", {
  rules: Permission.Ruleset,
  permission: Schema.String,
  resources: Schema.Array(Schema.String),
  reason: Schema.String.pipe(Schema.optional),
}) {
  override get message() {
    return this.reason ?? `Permission denied: ${this.permission}`;
  }
}

export type Error = BlockedError | CorrectedError;
