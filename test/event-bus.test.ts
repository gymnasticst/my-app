import assert from "node:assert/strict";
import test from "node:test";
import { EventBus } from "../src/core/events/bus.js";

test("delivers events to every active subscriber", () => {
  const bus = new EventBus<number>();
  const received: number[] = [];
  bus.subscribe((event) => received.push(event));
  bus.subscribe((event) => received.push(event * 2));

  bus.publish(3);
  assert.deepEqual(received, [3, 6]);
});

test("unsubscribe is idempotent and stops future delivery", () => {
  const bus = new EventBus<string>();
  const received: string[] = [];
  const unsubscribe = bus.subscribe((event) => received.push(event));

  unsubscribe();
  unsubscribe();
  bus.publish("ignored");

  assert.deepEqual(received, []);
  assert.equal(bus.subscriberCount, 0);
});

test("isolates subscriber failures and continues delivery", () => {
  const errors: unknown[] = [];
  const received: string[] = [];
  const bus = new EventBus<string>((error) => errors.push(error));
  bus.subscribe(() => { throw new Error("subscriber failed"); });
  bus.subscribe((event) => received.push(event));

  bus.publish("delivered");

  assert.equal(errors.length, 1);
  assert.deepEqual(received, ["delivered"]);
});

test("uses a stable listener snapshot during dispatch", () => {
  const bus = new EventBus<number>();
  const received: string[] = [];
  let unsubscribeSecond: () => void = () => undefined;
  bus.subscribe(() => {
    received.push("first");
    unsubscribeSecond();
    bus.subscribe(() => received.push("late"));
  });
  unsubscribeSecond = bus.subscribe(() => received.push("second"));

  bus.publish(1);
  assert.deepEqual(received, ["first", "second"]);
  bus.publish(2);
  assert.deepEqual(received, ["first", "second", "first", "late"]);
});

test("close clears subscribers and rejects new subscriptions", () => {
  const bus = new EventBus<number>();
  bus.subscribe(() => undefined);
  bus.close();

  assert.equal(bus.subscriberCount, 0);
  assert.doesNotThrow(() => bus.publish(1));
  assert.throws(() => bus.subscribe(() => undefined), /closed event bus/);
});
