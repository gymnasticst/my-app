import assert from "node:assert/strict";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { PermissionEngine } from "../src/core/permission/engine.js";

test("permission defaults require approval for shell, network and MCP actions", () => {
  const engine = new PermissionEngine(ConfigSchema.parse({}));

  assert.equal(engine.resolve("bash", "npm test"), "ask");
  assert.equal(engine.resolve("webfetch", "https://example.com"), "ask");
  assert.equal(engine.resolve("websearch", "CodeAgent coding agent"), "ask");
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
  assert.equal(engine.resolve("websearch", "CodeAgent"), "deny");
  assert.equal(engine.resolve("mcp", "filesystem.read_file"), "allow");
  assert.equal(engine.resolve("mcp", "filesystem.write_file"), "ask");
});

test("permission rules use last-match-wins ordering", () => {
  const engine = new PermissionEngine(
    ConfigSchema.parse({
      permission: {
        bash: {
          "*": "deny",
          "npm *": "allow",
        },
      },
    }),
  );

  assert.equal(engine.resolve("bash", "npm test"), "allow");
  assert.equal(engine.resolve("bash", "git status"), "deny");
});

test("agent permission rules append to global rules instead of replacing them", () => {
  const config = ConfigSchema.parse({
    permission: {
      bash: {
        "*": "deny",
        "npm *": "ask",
      },
    },
  });
  const engine = new PermissionEngine(config, {
    permission: {
      bash: {
        "npm test": "allow",
      },
    },
  });

  assert.equal(engine.resolve("bash", "git status"), "deny");
  assert.equal(engine.resolve("bash", "npm run build"), "ask");
  assert.equal(engine.resolve("bash", "npm test"), "allow");
});

test("shell command patterns ending in space-star also match the command without arguments", () => {
  const engine = new PermissionEngine(
    ConfigSchema.parse({
      permission: {
        bash: {
          "*": "deny",
          "git status *": "allow",
        },
      },
    }),
  );

  assert.equal(engine.resolve("bash", "git status"), "allow");
  assert.equal(engine.resolve("bash", "git status --short"), "allow");
  assert.equal(engine.resolve("bash", "git statusx"), "deny");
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


test("always approval is reused by later turns in the same session", async () => {
  const config = ConfigSchema.parse({});
  const approvals = new Set<string>();
  let askCount = 0;
  const request = {
    action: "bash" as const,
    resource: "touch allowed.txt",
    title: "Create allowed.txt",
  };
  const firstTurn = PermissionEngine.forSession(config, undefined, approvals, {
    sessionId: "ses_test",
    ask: async (permissionRequest) => {
      askCount += 1;
      approvals.add(`${permissionRequest.sessionId}:${permissionRequest.action}:${permissionRequest.resource}`);
      return "always";
    },
  });

  const first = await firstTurn.ensure(request);
  assert.deepEqual(first, { allowed: true, effect: "ask" });
  assert.equal(askCount, 1);
  assert.ok(approvals.has("ses_test:bash:touch allowed.txt"));

  const secondTurn = PermissionEngine.forSession(config, undefined, approvals, {
    sessionId: "ses_test",
    ask: async () => {
      askCount += 1;
      return "deny";
    },
  });
  const second = await secondTurn.ensure(request);
  assert.deepEqual(second, { allowed: true, effect: "allow" });
  assert.equal(askCount, 1, "the persisted session approval bypasses the next prompt");
});

test("always approval cannot override an explicit deny rule", () => {
  const config = ConfigSchema.parse({ permission: { bash: "deny" } });
  const approvals = new Set<string>(["ses_test:bash:rm -rf /"]);
  const engine = PermissionEngine.forSession(config, undefined, approvals, {
    sessionId: "ses_test",
  });

  assert.equal(engine.resolve("bash", "rm -rf /"), "deny");
});

test("always approval does not leak into another session", async () => {
  const config = ConfigSchema.parse({});
  const approvals = new Set<string>(["ses_first:bash:touch allowed.txt"]);
  let askCount = 0;
  const secondSession = PermissionEngine.forSession(config, undefined, approvals, {
    sessionId: "ses_second",
    ask: async () => {
      askCount += 1;
      return "deny";
    },
  });

  const result = await secondSession.ensure({
    action: "bash",
    resource: "touch allowed.txt",
    title: "Create allowed.txt",
  });

  assert.deepEqual(result, { allowed: false, effect: "ask" });
  assert.equal(askCount, 1);
});

test("deny and allow answers do not create persistent approvals", async () => {
  const config = ConfigSchema.parse({});
  const deniedApprovals = new Set<string>();
  const denied = PermissionEngine.forSession(config, undefined, deniedApprovals, {
    ask: async () => "deny",
  });
  assert.deepEqual(
    await denied.ensure({ action: "bash", resource: "id", title: "Show identity" }),
    { allowed: false, effect: "ask" },
  );
  assert.equal(deniedApprovals.size, 0);

  const allowedApprovals = new Set<string>();
  const allowed = PermissionEngine.forSession(config, undefined, allowedApprovals, {
    ask: async () => "allow",
  });
  assert.deepEqual(
    await allowed.ensure({ action: "bash", resource: "pwd", title: "Print directory" }),
    { allowed: true, effect: "ask" },
  );
  assert.equal(allowedApprovals.size, 0);
});
