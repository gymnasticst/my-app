import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readSettings } from "../src/core/config/loader.js";
import { readModelPreferences, rememberRecentModel, toggleFavoriteModel } from "../src/tui/solid/controllers/model-preferences.js";
import { resetPathsCache } from "../src/util/paths.js";

function temporaryHome(t: { after(callback: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "codeagent-model-preferences-"));
  const previous = process.env.CODEAGENT_HOME;
  process.env.CODEAGENT_HOME = root;
  resetPathsCache();
  t.after(() => {
    if (previous === undefined) delete process.env.CODEAGENT_HOME;
    else process.env.CODEAGENT_HOME = previous;
    resetPathsCache();
    rmSync(root, { recursive: true, force: true });
  });
}

test("model favorites toggle independently and persist in private settings", (t) => {
  temporaryHome(t);
  assert.deepEqual(readModelPreferences(), { favorites: [], recent: [] });
  assert.deepEqual(toggleFavoriteModel("openai/gpt-4o"), {
    favorites: ["openai/gpt-4o"],
    recent: [],
  });
  assert.deepEqual(toggleFavoriteModel("anthropic/claude-sonnet"), {
    favorites: ["openai/gpt-4o", "anthropic/claude-sonnet"],
    recent: [],
  });
  assert.deepEqual(toggleFavoriteModel("openai/gpt-4o"), {
    favorites: ["anthropic/claude-sonnet"],
    recent: [],
  });
  assert.deepEqual(readModelPreferences(), {
    favorites: ["anthropic/claude-sonnet"],
    recent: [],
  });
  assert.deepEqual(readSettings().modelFavorites, ["anthropic/claude-sonnet"]);
});

test("recent models are newest-first, unique and bounded", (t) => {
  temporaryHome(t);
  rememberRecentModel("openai/gpt-4o");
  rememberRecentModel("anthropic/claude-sonnet");
  rememberRecentModel("openai/gpt-4o");
  for (let index = 0; index < 15; index++) rememberRecentModel("provider/model-" + index);
  const preferences = readModelPreferences();
  assert.equal(preferences.recent.length, 12);
  assert.equal(preferences.recent[0], "provider/model-14");
  assert.equal(preferences.recent.includes("openai/gpt-4o"), false);
  assert.equal(preferences.recent.includes("anthropic/claude-sonnet"), false);
  assert.equal(new Set(preferences.recent).size, preferences.recent.length);
});

test("empty model references are rejected for favorites and ignored for recents", (t) => {
  temporaryHome(t);
  assert.throws(() => toggleFavoriteModel("  "), /cannot be empty/);
  assert.deepEqual(rememberRecentModel("  "), { favorites: [], recent: [] });
});
