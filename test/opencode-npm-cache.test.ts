import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect } from "effect";
import * as Npm from "../packages/core/src/npm.js";

test("npm package target separates scoped package roots and preserves explicit versions", () => {
  assert.deepEqual(Npm.target("@scope/provider/chat"), {
    name: "@scope/provider",
    install: "@scope/provider",
  });
  assert.deepEqual(Npm.target("@scope/provider@1.2.3/chat"), {
    name: "@scope/provider",
    install: "@scope/provider@1.2.3",
  });
  assert.deepEqual(Npm.target("provider-package@2.0.0/chat"), {
    name: "provider-package",
    install: "provider-package@2.0.0",
  });
  assert.deepEqual(Npm.target("@opencode/ai/providers/openai"), {
    name: "@opencode/ai",
    install: "@opencode/ai@2.4.3",
  });
});

test("npm cache resolves exported provider subpaths from an installed package directory", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-npm-resolve-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const packageDir = join(directory, "node_modules", "@scope", "provider");
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(join(packageDir, "package.json"), JSON.stringify({
    name: "@scope/provider",
    type: "module",
    exports: { "./chat": "./chat.js" },
  }));
  writeFileSync(join(packageDir, "chat.js"), "export const model = () => ({})");

  const resolved = await Effect.runPromise(Npm.make().resolve("@scope/provider/chat", directory));
  assert.equal(resolved, join(packageDir, "chat.js"));
});
