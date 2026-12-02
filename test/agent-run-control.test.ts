import assert from "node:assert/strict";
import test from "node:test";
import { createAgentRunControl } from "../src/tui/controllers/agent-run-control.js";

test("run control marks only the newest run as current", () => {
  const control = createAgentRunControl();
  const first = control.begin();
  const second = control.begin();
  assert.equal(first.isCurrent(), false);
  assert.equal(second.isCurrent(), true);
  assert.equal(first.controller.signal.aborted, false);
});

test("cancelling invalidates and aborts the active run", () => {
  const control = createAgentRunControl();
  const run = control.begin();
  control.cancel();
  assert.equal(run.controller.signal.aborted, true);
  assert.equal(run.isCurrent(), false);
  assert.equal(control.finish(run), false);
});

test("finishing a current run releases it without aborting its signal", () => {
  const control = createAgentRunControl();
  const run = control.begin();
  assert.equal(control.finish(run), true);
  assert.equal(run.controller.signal.aborted, false);
  assert.equal(run.isCurrent(), false);
});

test("abort invalidates a run during runtime teardown", () => {
  const control = createAgentRunControl();
  const run = control.begin();
  control.abort();
  assert.equal(run.controller.signal.aborted, true);
  assert.equal(run.isCurrent(), false);
});
