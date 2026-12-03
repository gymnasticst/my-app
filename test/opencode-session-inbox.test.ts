import assert from "node:assert/strict";
import test from "node:test";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import type { SessionInbox as InboxSchema } from "../packages/schema/src/session-inbox.js";
import { plan, type Control, type Prompt } from "../packages/core/src/session/inbox.js";

const prompt = (delivery: InboxSchema.Delivery, type: Prompt["type"] = "user"): Prompt => ({
  id: SessionMessage.ID.create(),
  type,
  delivery,
});

const compaction = (delivery: InboxSchema.Delivery): Control => ({
  id: SessionMessage.ID.create(),
  type: "compaction",
  delivery,
});

const move = (delivery: InboxSchema.Delivery): Control => ({
  id: SessionMessage.ID.create(),
  type: "move",
  delivery,
  payload: { location: { directory: "/tmp/next" }, projectID: "global" } as InboxSchema.MovePayload,
});

test("a steered compaction checkpoints before steered prompts", () => {
  const input = prompt("steer");
  const checkpoint = compaction("steer");
  assert.deepEqual(plan([input, checkpoint], "input"), { _tag: "Control", item: checkpoint });
});

test("steered prompts before a move promote without crossing the location boundary", () => {
  const before = prompt("steer");
  const relocation = move("steer");
  const after = prompt("steer", "synthetic");
  assert.deepEqual(plan([before, relocation, after], "input"), { _tag: "Promote", items: [before] });
  assert.deepEqual(plan([relocation, after], "input"), { _tag: "Control", item: relocation });
});

test("a queued prompt is promoted only at an input boundary", () => {
  const queued = prompt("queue");
  assert.deepEqual(plan([queued], "steer"), { _tag: "Parked" });
  assert.deepEqual(plan([queued], "control"), { _tag: "Parked" });
  assert.deepEqual(plan([queued], "input"), { _tag: "Promote", items: [queued] });
});

test("a queued control is handled at control boundaries but not steer boundaries", () => {
  const checkpoint = compaction("queue");
  assert.deepEqual(plan([checkpoint], "steer"), { _tag: "Parked" });
  assert.deepEqual(plan([checkpoint], "control"), { _tag: "Control", item: checkpoint });
  assert.deepEqual(plan([checkpoint], "input"), { _tag: "Control", item: checkpoint });
});

test("a parked queue head is not bypassed to reach a later control", () => {
  const queued = prompt("queue");
  const checkpoint = compaction("queue");
  assert.deepEqual(plan([queued, checkpoint], "control"), { _tag: "Parked" });
});

test("an empty inbox produces an empty boundary", () => {
  assert.deepEqual(plan([], "input"), { _tag: "Empty" });
});
