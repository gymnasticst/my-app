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

test("agent controller streams runtime events to subscribers in arrival order", async () => {
  const event = { type: "text.delta", sessionId: "s-1", messageId: "m-1", partIndex: 0, delta: "hello" } as const;
  const runtime = {
    run: async (input: RunInput) => {
      input.onEvent?.(event);
      return result();
    },
  } as unknown as AgentRuntime;
  const controller = createAgentController();
  const observed: unknown[] = [];
  const unsubscribe = controller.subscribe((value) => observed.push(value));
  await controller.run(runtime, { prompt: "hello" }, {
    onSuccess: () => undefined,
    onError: (error) => assert.fail(String(error)),
    onFinally: () => undefined,
  });
  unsubscribe();
  assert.deepEqual(observed, [event]);
  assert.deepEqual(controller.takeEvents(), [event]);
});

test("agent controller does not publish events from a cancelled run", async () => {
  const pending = deferred<RunResult>();
  let emit: RunInput["onEvent"] | undefined;
  const runtime = {
    run: (input: RunInput) => {
      emit = input.onEvent;
      return pending.promise;
    },
  } as unknown as AgentRuntime;
  const controller = createAgentController();
  const observed: unknown[] = [];
  controller.subscribe((event) => observed.push(event));
  const running = controller.run(runtime, { prompt: "slow task" }, {
    onSuccess: () => undefined,
    onError: () => undefined,
    onFinally: () => undefined,
  });
  controller.cancel();
  emit?.({ type: "idle", sessionId: "s-1" });
  pending.resolve(result());
  await running;
  assert.deepEqual(observed, []);
  assert.deepEqual(controller.takeEvents(), []);
});

test("a failing event subscriber does not interrupt other subscribers or the run", async () => {
  const event = { type: "text.delta", sessionId: "s-1", messageId: "m-1", partIndex: 0, delta: "ok" } as const;
  const runtime = {
    run: async (input: RunInput) => {
      input.onEvent?.(event);
      return result();
    },
  } as unknown as AgentRuntime;
  const controller = createAgentController();
  const observed: unknown[] = [];
  controller.subscribe(() => { throw new Error("broken view"); });
  controller.subscribe((value) => observed.push(value));

  let completed = false;
  await controller.run(runtime, { prompt: "hello" }, {
    onSuccess: () => { completed = true; },
    onError: (error) => assert.fail(String(error)),
    onFinally: () => undefined,
  });

  assert.equal(completed, true);
  assert.deepEqual(observed, [event]);
  assert.deepEqual(controller.takeEvents(), [event]);
});

test("dispose aborts work, clears buffered events and closes subscriptions", async () => {
  const pending = deferred<RunResult>();
  let signal: AbortSignal | undefined;
  let emit: RunInput["onEvent"] | undefined;
  const runtime = {
    run: (input: RunInput) => {
      signal = input.signal;
      emit = input.onEvent;
      return pending.promise;
    },
  } as unknown as AgentRuntime;
  const controller = createAgentController();
  const running = controller.run(runtime, { prompt: "work" }, {
    onSuccess: () => assert.fail("disposed run must not succeed"),
    onError: () => assert.fail("disposed run must not report a stale error"),
    onFinally: () => assert.fail("disposed run must not update a disposed view"),
  });
  emit?.({ type: "text.delta", sessionId: "s-1", messageId: "m-1", partIndex: 0, delta: "buffered" });
  controller.dispose();

  assert.equal(signal?.aborted, true);
  assert.deepEqual(controller.takeEvents(), []);
  assert.throws(() => controller.subscribe(() => undefined), /closed event bus/);
  emit?.({ type: "idle", sessionId: "s-1" });
  pending.resolve(result());
  await running;
  assert.deepEqual(controller.takeEvents(), []);
});

test("disposed controller rejects new runs and ignores late enqueued events", async () => {
  const controller = createAgentController();
  controller.dispose();
  controller.dispose();

  controller.enqueue({ type: "idle", sessionId: "s-1" });
  assert.deepEqual(controller.takeEvents(), []);
  await assert.rejects(
    controller.run({} as AgentRuntime, { prompt: "after dispose" }, {
      onSuccess: () => assert.fail("disposed controller must not run"),
      onError: () => undefined,
      onFinally: () => undefined,
    }),
    /disposed/,
  );
});
