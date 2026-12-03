/**
 * Adapted from OpenCode packages/core/src/session/inbox.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 *
 * Pure admission-order planner for steer/queue prompts and session controls.
 * Durable inbox storage and event-driven promotion are ported separately.
 *
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import type { SessionInbox as InboxSchema } from "../../../schema/src/session-inbox.js";
import type { SessionInbox as InboxInfo } from "../../../schema/src/session-inbox.js";
import type { SessionMessage } from "../../../schema/src/session-message.js";

/**
 * Which pending input a boundary may consume: "steer" promotes steers only,
 * while "input" also allows one queued input when no steers are waiting.
 */
export type Promotable = "input" | "steer";

/**
 * How far past steers a boundary may reach into the queue: "control" also
 * takes a control at the queue head while queued prompts stay parked.
 */
export type Reach = Promotable | "control";

/** A pending prompt promoted into the visible transcript. */
export type Prompt = {
  readonly id: SessionMessage.ID;
  readonly type: "user" | "synthetic";
  readonly delivery: InboxSchema.Delivery;
};

/** A pending control handled by the session runner rather than promoted. */
export type Control =
  | { readonly id: SessionMessage.ID; readonly type: "compaction"; readonly delivery: InboxSchema.Delivery }
  | {
      readonly id: SessionMessage.ID;
      readonly type: "move";
      readonly delivery: InboxSchema.Delivery;
      readonly payload: InboxSchema.MovePayload;
    };

/** A pending item considered by one execution boundary. */
export type Promotion = Prompt | Control;

/** What one boundary decides to do with the pending inbox. */
export type Boundary =
  | { readonly _tag: "Control"; readonly item: Control }
  | { readonly _tag: "Promote"; readonly items: readonly [Prompt, ...Prompt[]] }
  | { readonly _tag: "Parked" }
  | { readonly _tag: "Empty" };

const isPrompt = (item: Promotion): item is Prompt => item.type === "user" || item.type === "synthetic";
const isControl = (item: Promotion): item is Control => item.type === "compaction" || item.type === "move";

/**
 * Plans one boundary over pending items in admission order. Steers go first:
 * a steered compaction takes priority over prompts, while a steered move never
 * lets prompts from the next location cross the move boundary. With no steers,
 * the queue head is considered alone.
 */
export function plan(pending: readonly Promotion[], reach: Reach): Boundary {
  const steers = pending.filter((item) => item.delivery === "steer");
  const prompts: Prompt[] = [];
  for (const item of steers) {
    if (!isPrompt(item)) break;
    prompts.push(item);
  }
  const control = steers.find(isControl);

  // A move changes the active Location, so earlier prompts may be promoted first.
  // A compaction instead checkpoints the context before any steered prompt.
  if (control && (prompts.length === 0 || control.type === "compaction")) {
    return { _tag: "Control", item: control };
  }
  if (prompts.length > 0) return { _tag: "Promote", items: prompts as [Prompt, ...Prompt[]] };

  const queued = pending.find((item) => item.delivery === "queue");
  if (!queued) return { _tag: "Empty" };
  if (isPrompt(queued)) return reach === "input" ? { _tag: "Promote", items: [queued] } : { _tag: "Parked" };
  if (isControl(queued)) return reach === "steer" ? { _tag: "Parked" } : { _tag: "Control", item: queued };
  return { _tag: "Empty" };
}
/** Projects a durable inbox item into the planner's minimal scheduling shape. */
export function toPromotion(item: InboxInfo.Info): Promotion {
  switch (item.type) {
    case "user":
    case "synthetic":
      return { id: item.id, type: item.type, delivery: item.delivery };
    case "compaction":
      return { id: item.id, type: item.type, delivery: item.delivery };
    case "move":
      return { id: item.id, type: item.type, delivery: item.delivery, payload: item.payload };
  }
}
