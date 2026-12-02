import assert from "node:assert/strict";
import test from "node:test";
import { AgentRuntime } from "../src/core/agent/runtime.js";
import { createAgentRuntimeController } from "../src/tui/controllers/agent-runtime-controller.js";

function fakeRuntime(onClose: () => void = () => undefined): AgentRuntime {
  return { close: async () => onClose() } as unknown as AgentRuntime;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("runtime controller publishes ready and exposes the active runtime", async () => {
  const runtime = fakeRuntime();
  const controller = createAgentRuntimeController(async () => runtime);
  const states: string[] = [];
  controller.subscribe(() => states.push(controller.getSnapshot().state));

  assert.equal(await controller.start({} as never), runtime);
  assert.equal(controller.getRuntime(), runtime);
  assert.deepEqual(states, ["starting", "ready"]);
});

test("runtime created after stop is closed and never becomes active", async () => {
  const pending = deferred<AgentRuntime>();
  let closed = 0;
  const controller = createAgentRuntimeController(() => pending.promise);
  const starting = controller.start({} as never);
  await controller.stop();
  pending.resolve(fakeRuntime(() => { closed += 1; }));

  assert.equal(await starting, undefined);
  assert.equal(closed, 1);
  assert.equal(controller.getRuntime(), undefined);
  assert.equal(controller.getSnapshot().state, "stopped");
});

test("restarting closes the previous runtime before publishing the new one", async () => {
  let previousClosed = 0;
  const previous = fakeRuntime(() => { previousClosed += 1; });
  const next = fakeRuntime();
  let calls = 0;
  const controller = createAgentRuntimeController(async () => (++calls === 1 ? previous : next));

  await controller.start({} as never);
  await controller.start({} as never);

  assert.equal(previousClosed, 1);
  assert.equal(controller.getRuntime(), next);
});

test("runtime creation failure is observable and rethrown", async () => {
  const error = new Error("runtime boot failed");
  const controller = createAgentRuntimeController(async () => { throw error; });

  await assert.rejects(controller.start({} as never), error);
  assert.deepEqual(controller.getSnapshot(), { state: "failed", error });
});
