import assert from "node:assert/strict";
import test from "node:test";
import * as IntegrationRuntime from "../packages/core/src/integration-runtime.js";
import { IntegrationMethodID } from "../packages/schema/src/integration-id.js";
import { mergeIntegrationMethods } from "../packages/core/src/provider-config.js";

test("provider config adds key and environment methods without discarding plugin methods", () => {
  const oauthID = IntegrationMethodID.make("browser");
  const current: IntegrationRuntime.Method[] = [
    { type: "oauth", id: oauthID, label: "Browser login" },
    { type: "env", names: ["PLUGIN_TOKEN", "PLUGIN_REGION"] },
  ];
  const merged = mergeIntegrationMethods(current, [
    { type: "key", label: "Manually enter API Key" },
    { type: "env", names: ["CUSTOM_TOKEN", "PLUGIN_TOKEN"] },
  ]);

  assert.deepEqual(merged, [
    current[0],
    { type: "env", names: ["PLUGIN_TOKEN", "PLUGIN_REGION", "CUSTOM_TOKEN"] },
    { type: "key", label: "Manually enter API Key" },
  ]);
});

test("provider config preserves existing key method validation and label", () => {
  const form = [{ key: "organization", type: "string" as const, required: true }];
  const current: IntegrationRuntime.Method[] = [
    { type: "key", label: "Workspace API token", form },
  ];
  const merged = mergeIntegrationMethods(current, [
    { type: "key", label: "Manually enter API Key" },
  ]);

  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0], current[0]);
});

test("provider config merges methods by identity and does not duplicate repeated additions", () => {
  const id = IntegrationMethodID.make("device");
  const current: IntegrationRuntime.Method[] = [
    { type: "oauth", id, label: "Device login" },
  ];
  const additions: IntegrationRuntime.Method[] = [
    { type: "key", label: "API key" },
    { type: "key", label: "Another key label" },
    { type: "oauth", id, label: "Replacement OAuth" },
  ];
  const merged = mergeIntegrationMethods(current, additions);

  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0], current[0]);
  assert.deepEqual(merged[1], additions[0]);
});
