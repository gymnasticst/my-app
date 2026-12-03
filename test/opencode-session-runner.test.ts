import assert from "node:assert/strict";
import test from "node:test";
import * as SessionRunner from "../packages/core/src/session/runner/index.js";

const fresh: SessionRunner.Position = { _tag: "Fresh", forced: false };
const between: SessionRunner.Position = { _tag: "BetweenTurns" };
const continued: SessionRunner.Position = { _tag: "Continue", step: 2 };

test("continued model/tool steps can only promote steering input", () => {
  assert.equal(SessionRunner.reach(continued, true, "input"), "control");
  assert.equal(SessionRunner.reach(continued, true, "steer"), "control");
  assert.equal(SessionRunner.reach(continued, false, "input"), "steer");
  assert.equal(SessionRunner.reach(continued, false, "steer"), "steer");
});

test("fresh and between-turn boundaries respect the caller promotion scope", () => {
  for (const position of [fresh, between]) {
    assert.equal(SessionRunner.reach(position, true, "input"), "input");
    assert.equal(SessionRunner.reach(position, false, "input"), "input");
    assert.equal(SessionRunner.reach(position, true, "steer"), "control");
    assert.equal(SessionRunner.reach(position, false, "steer"), "control");
  }
});

test("runner drain results preserve the next continuation position", () => {
  const moved = SessionRunner.DrainResult.Moved({ at: continued });
  const reloaded = SessionRunner.DrainResult.Reloaded({ at: between });
  const complete = SessionRunner.DrainResult.Complete({});
  assert.deepEqual(moved, { _tag: "Moved", at: continued });
  assert.deepEqual(reloaded, { _tag: "Reloaded", at: between });
  assert.deepEqual(complete, { _tag: "Complete" });
});
