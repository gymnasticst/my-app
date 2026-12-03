import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import * as State from "../packages/core/src/state.js";

test("scoped transforms rebuild state and are removed when their scope closes", async () => {
  const state = State.create({
    initial: () => ({ values: [] as string[] }),
    editor: (value) => ({
      add: (item: string) => value.values.push(item),
    }),
  });

  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    yield* state.transform((editor) => editor.add("registered"));
    assert.deepEqual(state.get().values, ["registered"]);
  })));

  assert.deepEqual(state.get().values, []);
});

test("batch coalesces notifications while reads observe all registered transforms", async () => {
  let notifications = 0;
  const state = State.create({
    initial: () => ({ values: [] as string[] }),
    editor: (value) => ({
      add: (item: string) => value.values.push(item),
    }),
    notify: () => Effect.sync(() => { notifications += 1; }),
  });

  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    yield* State.batch(Effect.gen(function* () {
      yield* state.transform((editor) => editor.add("first"));
      yield* state.transform((editor) => editor.add("second"));
      assert.deepEqual(state.get().values, ["first", "second"]);
    }));
    assert.equal(notifications, 1);
  })));
});

test("reload notifies only when the projected state changes", async () => {
  const seen: number[] = [];
  const notify = State.changes(
    (value: { count: number }) => value.count,
    (value) => Effect.sync(() => { seen.push(value.count); }),
  );

  await Effect.runPromise(notify({ count: 1 }));
  await Effect.runPromise(notify({ count: 1 }));
  await Effect.runPromise(notify({ count: 2 }));

  assert.deepEqual(seen, [1, 2]);
});

test("shutdown permanently closes state without notifying observers", async () => {
  let notifications = 0;
  const state = State.create({
    initial: () => ({ value: 0 }),
    editor: (value) => ({ increment: () => { value.value += 1; } }),
    notify: () => Effect.sync(() => { notifications += 1; }),
  });

  await Effect.runPromise(State.shutdown(state.reload()));
  await Effect.runPromise(state.reload());

  assert.equal(notifications, 0);
});
