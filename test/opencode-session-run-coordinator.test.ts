import assert from "node:assert/strict";
import test from "node:test";
import { Deferred, Effect, Fiber } from "effect";
import { make } from "../packages/core/src/session/run-coordinator.js";

test("run coordinator coalesces wake scopes and serializes each key independently", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    const calls: { key: string; force: boolean; scope: "input" | "steer" }[] = [];
    const coordinator = yield* make({
      drain: (key: string, force: boolean, scope: "input" | "steer") =>
        Effect.sync(() => calls.push({ key, force, scope })).pipe(
          Effect.andThen(
            key === "a" && calls.filter((call) => call.key === "a").length === 1
              ? Deferred.await(gate)
              : Effect.void,
          ),
        ),
    });

    yield* coordinator.wake("a", "steer");
    yield* coordinator.wake("a", "input");
    yield* coordinator.wake("a", "steer");
    yield* coordinator.wake("b", "steer");
    yield* coordinator.awaitIdle("b");
    yield* Deferred.succeed(gate, undefined);
    yield* coordinator.awaitIdle("a");

    assert.deepEqual(calls.filter((call) => call.key === "a"), [
      { key: "a", force: false, scope: "steer" },
      { key: "a", force: false, scope: "input" },
    ]);
    assert.deepEqual(calls.filter((call) => call.key === "b"), [
      { key: "b", force: false, scope: "steer" },
    ]);
    assert.deepEqual(yield* coordinator.active, new Set());
  }));

  await Effect.runPromise(program);
});

test("interrupt acknowledges immediately and settles the owned execution once", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const settled: { reason: string | undefined; interrupted: boolean }[] = [];
    const coordinator = yield* make<string, never, string>({
      started: () => Deferred.succeed(started, undefined),
      drain: () => Effect.never,
      settled: (_key, exit, reason) =>
        Effect.sync(() => settled.push({ reason, interrupted: exit._tag === "Failure" })),
    });

    yield* coordinator.wake("session");
    yield* Deferred.await(started);
    assert.equal(yield* coordinator.isActive("session"), true);
    assert.equal(yield* coordinator.interrupt("session", "user"), true);
    assert.equal(coordinator.interruption("session"), "user");
    yield* coordinator.awaitIdle("session");

    assert.deepEqual(settled, [{ reason: "user", interrupted: true }]);
    assert.equal(yield* coordinator.isActive("session"), false);
    assert.equal(yield* coordinator.interrupt("session", "user"), false);
  }));

  await Effect.runPromise(program);
});

test("a wake during terminal settlement starts a successor execution", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const settling = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const calls: { force: boolean; scope: "input" | "steer" }[] = [];
    let settlements = 0;
    const coordinator = yield* make({
      drain: (_key: string, force: boolean, scope: "input" | "steer") =>
        Effect.sync(() => calls.push({ force, scope })),
      settled: () =>
        Effect.gen(function* () {
          settlements += 1;
          if (settlements === 1) {
            yield* Deferred.succeed(settling, undefined);
            yield* Deferred.await(release);
          }
        }),
    });

    yield* coordinator.wake("session", "input");
    yield* Deferred.await(settling);
    yield* coordinator.wake("session", "steer");
    yield* Deferred.succeed(release, undefined);
    yield* coordinator.awaitIdle("session");

    assert.deepEqual(calls, [
      { force: false, scope: "input" },
      { force: false, scope: "steer" },
    ]);
    assert.equal(settlements, 2);
    assert.deepEqual(yield* coordinator.active, new Set());
  }));

  await Effect.runPromise(program);
});

test("run forces the initial drain and joins an already active execution", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const release = yield* Deferred.make<void>();
    const started = yield* Deferred.make<void>();
    const calls: { force: boolean; scope: "input" | "steer" }[] = [];
    const coordinator = yield* make({
      drain: (_key: string, force: boolean, scope: "input" | "steer") =>
        Effect.sync(() => calls.push({ force, scope })).pipe(
          Effect.andThen(Deferred.succeed(started, undefined)),
          Effect.andThen(Deferred.await(release)),
        ),
    });

    const first = yield* Effect.fork(coordinator.run("session"));
    yield* Deferred.await(started);
    const second = yield* Effect.fork(coordinator.run("session"));
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(first);
    yield* Fiber.join(second);

    assert.deepEqual(calls, [{ force: true, scope: "input" }]);
    assert.equal(yield* coordinator.isActive("session"), false);
  }));

  await Effect.runPromise(program);
});
