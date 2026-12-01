import assert from "node:assert/strict";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { PermissionEngine } from "../src/core/permission/engine.js";

test("permission defaults require approval for shell, network and MCP actions", () => {
  const engine = new PermissionEngine(ConfigSchema.parse({}));

  assert.equal(engine.resolve("bash", "npm test"), "ask");
  assert.equal(engine.resolve("webfetch", "https://example.com"), "ask");
  assert.equal(engine.resolve("websearch", "Ferro coding agent"), "ask");
  assert.equal(engine.resolve("mcp", "filesystem.write_file"), "ask");
});

test("project file operations remain available by default", () => {
  const engine = new PermissionEngine(ConfigSchema.parse({}));

  assert.equal(engine.resolve("read", "src/index.ts"), "allow");
  assert.equal(engine.resolve("write", "src/new.ts"), "allow");
  assert.equal(engine.resolve("edit", "src/index.ts"), "allow");
  assert.equal(engine.resolve("external_directory", "/tmp/outside.txt"), "ask");
});

test("explicit permission rules override defaults", () => {
  const engine = new PermissionEngine(
    ConfigSchema.parse({
      permission: {
        bash: "deny",
        webfetch: "allow",
        websearch: "deny",
        mcp: { "filesystem.read_*": "allow" },
      },
    }),
  );

  assert.equal(engine.resolve("bash", "npm test"), "deny");
  assert.equal(engine.resolve("webfetch", "https://example.com"), "allow");
  assert.equal(engine.resolve("websearch", "Ferro"), "deny");
  assert.equal(engine.resolve("mcp", "filesystem.read_file"), "allow");
  assert.equal(engine.resolve("mcp", "filesystem.write_file"), "ask");
});

test("auto-approve is an explicit opt-in for ask rules", async () => {
  let asked = false;
  const engine = new PermissionEngine(ConfigSchema.parse({}), undefined, {
    autoApprove: true,
    ask: async () => {
      asked = true;
      return "deny";
    },
  });

  const result = await engine.ensure({
    action: "bash",
    resource: "npm test",
    title: "Run tests",
  });

  assert.deepEqual(result, { allowed: true, effect: "ask" });
  assert.equal(asked, false);
});
