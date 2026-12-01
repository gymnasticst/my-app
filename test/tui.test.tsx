import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import React from "react";
import { testRender } from "@opentui/react/test-utils";
import { App } from "../src/tui/app.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { loadAgents } from "../src/core/agent/agents.js";
import { ProviderRegistry } from "../src/core/providers/registry.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { getTheme } from "../src/tui/themes.js";

function stripAnsi(input: string): string {
  return input
    .replace(/\x1b\][^\x07]*\x07/g, "")
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")
    .replace(/\r/g, "");
}

test("tui: App renders a full frame with brand, composer, agents and status bar", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-tui-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new SessionStore(":memory:");
  t.after(() => store.close());

  const config = ConfigSchema.parse({ default_agent: "build" });
  const setup = await testRender(
    React.createElement(App, {
      directory: root,
      config,
      store,
      snapshots: new SnapshotStore(store, join(root, "snapshots")),
      providers: new ProviderRegistry(config, {}),
      agents: loadAgents(config, root),
      initialAgent: "build",
      initialTheme: getTheme("codeagent").name,
      git: { isRepo: false, branch: undefined, root: undefined, status: undefined, recentCommits: [] },
    }),
    // At 110 columns OpenCode's 42-column vertical session rail is visible.
    // Keep this full-frame shortcut assertion below that responsive breakpoint.
    { width: 104, height: 30 },
  );
  t.after(async () => setup.dispose());
  await setup.flush();

  const text = stripAnsi(setup.captureCharFrame());
  assert.ok(text.length > 200, `frame has ${text.length} visible characters`);
  for (const needle of ["CODEAGENT", "Ask CodeAgent", "build", "ctrl+p", "No model configured"]) {
    assert.ok(text.includes(needle), `frame contains ${JSON.stringify(needle)}:\n${text.slice(0, 1200)}`);
  }
  assert.ok(!/Failed to start agent runtime/.test(text), `runtime started:\n${text.slice(0, 1200)}`);
});


test("tui: App remains renderable in a narrow, short terminal", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-tui-small-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new SessionStore(":memory:");
  t.after(() => store.close());

  const config = ConfigSchema.parse({ default_agent: "build" });
  const setup = await testRender(
    React.createElement(App, {
      directory: root,
      config,
      store,
      snapshots: new SnapshotStore(store, join(root, "snapshots")),
      providers: new ProviderRegistry(config, {}),
      agents: loadAgents(config, root),
      initialAgent: "build",
      initialTheme: getTheme("codeagent").name,
      git: { isRepo: false, branch: undefined, root: undefined, status: undefined, recentCommits: [] },
    }),
    { width: 40, height: 12 },
  );
  t.after(async () => setup.dispose());
  await setup.flush();

  const frame = stripAnsi(setup.captureCharFrame());
  assert.ok(frame.includes("CODEAGENT"), `brand remains visible in compact frame:\n${frame}`);
  assert.ok(frame.includes("Ask CodeAgent"), `composer remains visible in compact frame:\n${frame}`);
  assert.ok(frame.includes("No model configured"), `status remains visible in compact frame:\n${frame}`);
});
