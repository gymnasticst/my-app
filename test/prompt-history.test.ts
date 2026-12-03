import assert from "node:assert/strict";
import test from "node:test";
import { createPromptHistoryController, parsePromptHistory } from "../src/tui/controllers/prompt-history.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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


test("prompt history persists JSONL entries and restores them in a new controller", () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-prompt-history-"));
  const path = join(directory, "state", "prompt-history.jsonl");
  try {
    const first = createPromptHistoryController(50, path);
    first.add("first task");
    first.add("second task");

    const restored = createPromptHistoryController(50, path);
    assert.equal(restored.step(-1, "draft"), "second task");
    assert.equal(restored.step(-1, "second task"), "first task");
    assert.deepEqual(restored.entries(), ["first task", "second task"]);
    assert.deepEqual(parsePromptHistory(readFileSync(path, "utf8")), ["first task", "second task"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("prompt history ignores malformed JSONL lines and enforces the upstream limit", () => {
  const source = [
    JSON.stringify({ prompt: "one" }),
    "{broken",
    JSON.stringify({ prompt: "two" }),
    JSON.stringify({ prompt: "" }),
    JSON.stringify({ prompt: "three" }),
  ].join("\\n");
  assert.deepEqual(parsePromptHistory(source, 2), ["two", "three"]);
});

test("prompt history only suppresses consecutive duplicate entries", () => {
  const history = createPromptHistoryController(10);
  history.add("same");
  history.add("other");
  history.add("same");
  assert.deepEqual(history.entries(), ["same", "other", "same"]);
});
