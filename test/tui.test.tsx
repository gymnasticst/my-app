import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
import { finishChunk, mockConfig, openSse, sseDone, startMockProvider, textChunk } from "./helpers.js";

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
    { width: 110, height: 30 },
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


test("tui: first Tab completes slash commands and @files", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-tui-complete-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "hello.ts"), "export const hello = true;\n", "utf8");

  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const config = ConfigSchema.parse({});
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
    { width: 110, height: 30 },
  );
  t.after(async () => setup.dispose());
  await setup.flush();

  await setup.mockInput.typeText("/th");
  setup.mockInput.pressTab();
  await setup.flush();
  assert.ok(stripAnsi(setup.captureCharFrame()).includes("/theme"), "first Tab completes a slash command");

  setup.mockInput.pressEscape();
  await setup.flush();
  await setup.mockInput.typeText("@hel");
  setup.mockInput.pressTab();
  await setup.flush();
  assert.ok(stripAnsi(setup.captureCharFrame()).includes("@hello.ts"), "first Tab completes a project file mention");
});

test("tui: completed reply replaces the welcome transcript", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-tui-reply-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const provider = await startMockProvider((_request, res) => {
    openSse(res);
    res.write(textChunk("Response from mock provider."));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());

  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const config = ConfigSchema.parse(mockConfig(provider.baseURL));
  const setup = await testRender(
    React.createElement(App, {
      directory: root,
      config,
      store,
      snapshots: new SnapshotStore(store, join(root, "snapshots")),
      providers: new ProviderRegistry(config, {}),
      agents: loadAgents(config, root),
      initialModel: config.model,
      initialAgent: "build",
      initialTheme: getTheme("codeagent").name,
      git: { isRepo: false, branch: undefined, root: undefined, status: undefined, recentCommits: [] },
    }),
    { width: 110, height: 30 },
  );
  t.after(async () => setup.dispose());
  await setup.flush();

  await setup.mockInput.typeText("hello from manual");
  setup.mockInput.pressEnter();
  const frame = stripAnsi(await setup.waitForFrame((value) => value.includes("Response from mock provider.")));
  assert.ok(frame.includes("hello from manual"), "the submitted prompt remains in the transcript");
  assert.ok(!frame.includes("Ask CodeAgent to build, fix or explain something."), "welcome copy is removed after the first reply");
});
