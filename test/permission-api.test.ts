import assert from "node:assert/strict";
import test from "node:test";
import { PermissionBroker } from "../src/server/opencode/permission-api.js";

test("OpenCode permission broker publishes, waits and resolves decisions", async () => {
  const events: Array<{ type: string; data: Record<string, unknown> }> = [];
  const broker = new PermissionBroker((type, data) => events.push({ type, data }));

  const oncePending = broker.ask({
    sessionId: "ses_permission",
    action: "bash",
    resource: "echo one",
    title: "Run command",
    details: "Command requires approval",
  });
  const onceRequest = broker.list("ses_permission")[0];
  assert.ok(onceRequest);
  assert.equal(onceRequest.action, "bash");
  assert.deepEqual(onceRequest.resources, ["echo one"]);
  assert.equal(broker.get("ses_permission", onceRequest.id)?.id, onceRequest.id);
  assert.equal(broker.reply("ses_permission", onceRequest.id, "once"), true);
  assert.equal(await oncePending, "allow");

  const alwaysPending = broker.ask({
    sessionId: "ses_permission",
    action: "webfetch",
    resource: "https://example.com",
    title: "Fetch URL",
  });
  const alwaysRequest = broker.list("ses_permission")[0];
  assert.ok(alwaysRequest);
  assert.equal(broker.reply("ses_permission", alwaysRequest.id, "always"), true);
  assert.equal(await alwaysPending, "always");

  const rejectedPending = broker.ask({
    sessionId: "ses_permission",
    action: "mcp",
    resource: "tool:external",
    title: "Run external tool",
  });
  const rejectedRequest = broker.list("ses_permission")[0];
  assert.ok(rejectedRequest);
  broker.cancelSession("ses_permission");
  assert.equal(await rejectedPending, "deny");

  assert.equal(broker.list("ses_permission").length, 0);
  assert.deepEqual(events.map((event) => event.type), [
    "permission.asked",
    "permission.replied",
    "permission.asked",
    "permission.replied",
    "permission.asked",
    "permission.replied",
  ]);
  assert.equal(events[1]?.data.reply, "once");
  assert.equal(events[3]?.data.reply, "always");
  assert.equal(events[5]?.data.reply, "reject");
});
