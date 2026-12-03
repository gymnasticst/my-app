import assert from "node:assert/strict";
import test from "node:test";
import { createPromptHistoryController, parsePromptHistory, type PromptHistoryEntry } from "../src/tui/controllers/prompt-history.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function entry(text: string, extra: Partial<PromptHistoryEntry> = {}): PromptHistoryEntry {
  return {
    text,
    files: [],
    agents: [],
    skills: [],
    pasted: [],
    mode: "normal",
    ...extra,
  };
}

test("prompt history moves backward and restores the current structured draft", () => {
  const history = createPromptHistoryController();
  history.add("first task");
  history.add("second task");

  assert.equal(history.step(-1, entry("unfinished draft"))?.text, "second task");
  assert.equal(history.step(-1, entry("second task"))?.text, "first task");
  assert.equal(history.step(1, entry("first task"))?.text, "second task");
  assert.equal(history.step(1, entry("second task"))?.text, "unfinished draft");
  assert.equal(history.isNavigating(), false);
});

test("prompt history de-duplicates entries and bounds its size", () => {
  const history = createPromptHistoryController(2);
  history.add("first");
  history.add("second");
  history.add("first");
  history.add("third");

  assert.equal(history.step(-1, entry(""))?.text, "third");
  assert.equal(history.step(-1, entry(""))?.text, "first");
  assert.equal(history.step(-1, entry(""))?.text, "first");
});

test("prompt history reset exits navigation without deleting entries", () => {
  const history = createPromptHistoryController();
  history.add("saved");
  assert.equal(history.step(-1, entry("draft"))?.text, "saved");
  history.reset();
  assert.equal(history.isNavigating(), false);
  assert.equal(history.step(-1, entry("new draft"))?.text, "saved");
});

test("prompt history persists structured JSONL entries and restores them in a new controller", () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-prompt-history-"));
  const path = join(directory, "state", "prompt-history.jsonl");
  try {
    const first = createPromptHistoryController(50, path);
    first.add(entry("first task"));
    first.add(entry("second task", {
      files: [{ uri: "file:///project/image.png", name: "image.png" }],
      pasted: [{ placeholder: "[Pasted ~3 lines]", text: "one\ntwo\nthree" }],
    }));

    const restored = createPromptHistoryController(50, path);
    assert.equal(restored.step(-1, entry("draft"))?.text, "second task");
    assert.equal(restored.step(-1, entry("second task"))?.text, "first task");
    assert.deepEqual(restored.entries().map((item) => item.text), ["first task", "second task"]);
    assert.deepEqual(parsePromptHistory(readFileSync(path, "utf8")), first.entries());
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("prompt history migrates legacy JSONL lines and ignores malformed entries", () => {
  const source = [
    JSON.stringify({ prompt: "one" }),
    "{broken",
    JSON.stringify({ prompt: "!shell command" }),
    JSON.stringify({ prompt: "" }),
    JSON.stringify({ text: "three", files: [], agents: [], skills: [], pasted: [], mode: "normal" }),
  ].join("\n");
  const parsed = parsePromptHistory(source, 2);
  assert.deepEqual(parsed.map((item) => item.text), ["shell command", "three"]);
  assert.equal(parsed[0]?.mode, "shell");
});

test("prompt history only suppresses consecutive duplicate entries", () => {
  const history = createPromptHistoryController(10);
  history.add("same");
  history.add("other");
  history.add("same");
  assert.deepEqual(history.entries().map((item) => item.text), ["same", "other", "same"]);
});
