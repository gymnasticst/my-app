import assert from "node:assert/strict";
import test from "node:test";
import { createPromptHistoryController } from "../src/tui/controllers/prompt-history.js";

test("prompt history moves backward and restores the current draft", () => {
  const history = createPromptHistoryController();
  history.add("first task");
  history.add("second task");

  assert.equal(history.step(-1, "unfinished draft"), "second task");
  assert.equal(history.step(-1, "second task"), "first task");
  assert.equal(history.step(1, "first task"), "second task");
  assert.equal(history.step(1, "second task"), "unfinished draft");
  assert.equal(history.isNavigating(), false);
});

test("prompt history de-duplicates entries and bounds its size", () => {
  const history = createPromptHistoryController(2);
  history.add("first");
  history.add("second");
  history.add("first");
  history.add("third");

  assert.equal(history.step(-1, ""), "third");
  assert.equal(history.step(-1, ""), "first");
  assert.equal(history.step(-1, ""), "first");
});

test("prompt history reset exits navigation without deleting entries", () => {
  const history = createPromptHistoryController();
  history.add("saved");
  assert.equal(history.step(-1, "draft"), "saved");
  history.reset();
  assert.equal(history.isNavigating(), false);
  assert.equal(history.step(-1, "new draft"), "saved");
});
