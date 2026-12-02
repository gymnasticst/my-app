import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRuntime, RunInput, RunResult } from "../src/core/agent/runtime.js";
import { createAgentController } from "../src/tui/controllers/agent-controller.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function result(sessionId = "s-1"): RunResult {
  return {
    sessionId,
    messageId: "m-1",
    text: "complete",
    session: { id: sessionId, title: "Session", directory: "/project", createdAt: 1, updatedAt: 1 },
  };
}

test("agent controller forwards the backend result and always finishes a current run", async () => {
  const pending = deferred<RunResult>();
  const runtime = { run: () => pending.promise } as unknown as AgentRuntime;
  const controller = createAgentController();
  const calls: string[] = [];
  const running = controller.run(runtime, { prompt: "hello" }, {
    onSuccess: (value) => calls.push(value.text),
    onError: () => calls.push("error"),
    onFinally: () => calls.push("finally"),
  });
  pending.resolve(result());
  await running;
  assert.deepEqual(calls, ["complete", "finally"]);
});

test("cancel invalidates a pending run so its late result cannot update the UI", async () => {
  const pending = deferred<RunResult>();
  const runtime = { run: (_input: RunInput) => pending.promise } as unknown as AgentRuntime;
  const controller = createAgentController();
  const calls: string[] = [];
  const running = controller.run(runtime, { prompt: "slow task" }, {
    onSuccess: () => calls.push("success"),
    onError: () => calls.push("error"),
    onFinally: () => calls.push("finally"),
  });
  controller.cancel();
  pending.resolve(result());
  await running;
  assert.deepEqual(calls, []);
});

test("event buffer preserves event order and drains atomically", () => {
  const controller = createAgentController();
  const first = { type: "text.delta", sessionId: "s-1", messageId: "m-1", partIndex: 0, delta: "A" } as const;
  const second = { ...first, delta: "B" };
  controller.enqueue(first);
  controller.enqueue(second);
  assert.deepEqual(controller.takeEvents(), [first, second]);
  assert.deepEqual(controller.takeEvents(), []);
});

test("abort invalidates the active run and clears its signal", async () => {
  const pending = deferred<RunResult>();
  let signal: AbortSignal | undefined;
  const runtime = {
    run: (input: RunInput) => {
      signal = input.signal;
      return pending.promise;
    },
  } as unknown as AgentRuntime;
  const controller = createAgentController();
  const running = controller.run(runtime, { prompt: "task" }, {
    onSuccess: () => assert.fail("aborted run must not succeed"),
    onError: () => assert.fail("aborted run must not report a stale error"),
    onFinally: () => assert.fail("aborted run is finalized by the owner"),
  });
  controller.abort();
  assert.equal(signal?.aborted, true);
  pending.resolve(result());
  await running;
});
