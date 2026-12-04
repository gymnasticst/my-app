import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect } from "effect";
import * as ConfigRuntime from "../packages/core/src/config-runtime.js";

test("config runtime loads global-to-project JSONC overlays in precedence order", async () => {
  const root = mkdtempSync(join(tmpdir(), "ca-config-runtime-"));
  const project = join(root, "project");
  mkdirSync(join(project, ".ca"), { recursive: true });
  writeFileSync(join(root, "ca.json"), JSON.stringify({
    model: "openai/gpt-4o",
    providers: { custom: { name: "Root", models: { first: { name: "First" } } } },
  }));
  writeFileSync(join(project, "ca.jsonc"), `{
    // Project provider metadata wins over the parent config.
    "providers": { "custom": { "name": "Project", "models": { "second": { "name": "Second" }, }, }, },
  }`);
  writeFileSync(join(project, ".ca", "ca.json"), JSON.stringify({
    providers: { nested: { name: "Nested" } },
  }));

  try {
    const loaded = await Effect.runPromise(ConfigRuntime.load({ directory: project, global: false }));
    assert.equal(loaded.directory, project);
    assert.equal(loaded.info.model?.providerID, "openai");
    assert.equal(loaded.info.model?.model, "gpt-4o");
    assert.equal(loaded.info.providers?.custom?.name, "Project");
    assert.equal(loaded.info.providers?.custom?.models?.first?.name, "First");
    assert.equal(loaded.info.providers?.custom?.models?.second?.name, "Second");
    assert.equal(loaded.info.providers?.nested?.name, "Nested");
    assert.deepEqual(loaded.sources, [
      join(root, "ca.json"),
      join(project, "ca.jsonc"),
      join(project, ".ca", "ca.json"),
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("config runtime reports invalid JSONC as a typed load error", async () => {
  const root = mkdtempSync(join(tmpdir(), "ca-config-invalid-"));
  writeFileSync(join(root, "ca.jsonc"), "{ invalid: true }");
  try {
    const result = await Effect.runPromise(Effect.either(ConfigRuntime.load({
      directory: root,
      global: false,
    })));
    assert.equal(result._tag, "Left");
    if (result._tag === "Left") {
      assert.ok(result.left instanceof ConfigRuntime.ConfigLoadError);
      assert.match(result.left.message, /Invalid JSON/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
