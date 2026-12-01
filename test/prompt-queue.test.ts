import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_QUEUED_PROMPTS,
  enqueuePrompt,
  dequeuePrompt,
} from "../src/tui/prompt-queue.js";

test("prompt queue preserves FIFO order and copies image attachments", () => {
  const first = enqueuePrompt([], { text: "first", images: ["a.png"] });
  assert.ok(first);
  const second = enqueuePrompt(first, { text: "second", images: [] });
  assert.ok(second);
  const queued = dequeuePrompt(second);
  assert.ok(queued);
  assert.equal(queued.next.text, "first");
  assert.deepEqual(queued.next.images, ["a.png"]);
  assert.deepEqual(queued.rest.map((item) => item.text), ["second"]);
});

test("prompt queue enforces a bounded capacity", () => {
  let queue: ReturnType<typeof enqueuePrompt> = [];
  for (let index = 0; index < MAX_QUEUED_PROMPTS; index++) {
    queue = enqueuePrompt(queue!, { text: String(index), images: [] });
    assert.ok(queue);
  }
  assert.equal(queue?.length, MAX_QUEUED_PROMPTS);
  assert.equal(enqueuePrompt(queue!, { text: "overflow", images: [] }), undefined);
});

test("dequeue returns undefined for an empty queue", () => {
  assert.equal(dequeuePrompt([]), undefined);
});
