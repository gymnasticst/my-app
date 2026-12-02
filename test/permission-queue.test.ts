import assert from "node:assert/strict";
import test from "node:test";
import { createPermissionQueue } from "../src/tui/controllers/permission-queue.js";
import type { PermissionRequest } from "../src/core/permission/engine.js";

function request(id: string): PermissionRequest {
  return { id } as PermissionRequest;
}

test("permission queue preserves FIFO order and resolves each decision", async () => {
  const queue = createPermissionQueue();
  const first = request("first");
  const second = request("second");
  const firstAnswer = queue.enqueue(first);
  const secondAnswer = queue.enqueue(second);

  assert.equal(queue.size, 2);
  assert.equal(queue.peek(), first);
  assert.equal(queue.answer("allow"), second);
  assert.equal(await firstAnswer, "allow");
  assert.equal(queue.answer("deny"), undefined);
  assert.equal(await secondAnswer, "deny");
  assert.equal(queue.size, 0);
});

test("denyAll resolves every pending permission as denied", async () => {
  const queue = createPermissionQueue();
  const first = queue.enqueue(request("first"));
  const second = queue.enqueue(request("second"));

  assert.equal(queue.denyAll(), 2);
  assert.deepEqual(await Promise.all([first, second]), ["deny", "deny"]);
  assert.equal(queue.peek(), undefined);
  assert.equal(queue.denyAll(), 0);
});

test("permission queue notifies subscribers when prompts arrive and are answered", () => {
  const queue = createPermissionQueue();
  const first = request("first");
  const second = request("second");
  const snapshots: Array<string | undefined> = [];
  const unsubscribe = queue.subscribe(() => snapshots.push(queue.peek()?.resource));

  const firstAnswer = queue.enqueue(first);
  const secondAnswer = queue.enqueue(second);
  queue.answer("allow");
  queue.answer("deny");
  unsubscribe();

  assert.deepEqual(snapshots, ["first", "first", "second", undefined]);
  assert.equal(queue.size, 0);
  void firstAnswer;
  void secondAnswer;
});
