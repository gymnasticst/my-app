import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import React, { act } from "react";
import { testRender } from "@opentui/react/test-utils";
import { App } from "../src/tui/app.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { loadAgents } from "../src/core/agent/agents.js";
import { ProviderRegistry } from "../src/core/providers/registry.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { getTheme } from "../src/tui/themes.js";
import { finishChunk, mockConfig, openSse, sseDone, startMockProvider, textChunk, toolCallChunks } from "./helpers.js";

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

  await act(async () => {
    await setup.mockInput.pasteBracketedText("/th");
    setup.mockInput.pressTab();
  });
  await setup.flush();
  assert.ok(stripAnsi(setup.captureCharFrame()).includes("/theme"), "first Tab completes a slash command");

  act(() => setup.mockInput.pressEscape());
  await setup.flush();
  await act(async () => {
    await setup.mockInput.pasteBracketedText("@hel");
    setup.mockInput.pressTab();
  });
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

  await act(async () => {
    await setup.mockInput.pasteBracketedText("hello from manual");
    setup.mockInput.pressEnter();
  });
  const frame = stripAnsi(await setup.waitForFrame((value) => value.includes("Response from mock provider.")));
  assert.ok(frame.includes("hello from manual"), "the submitted prompt remains in the transcript");
  assert.ok(!frame.includes("Ask CodeAgent to build, fix or explain something."), "welcome copy is removed after the first reply");
});


test("tui: bash approvals deny, allow and persist always for the active session", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "codeagent-tui-permission-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const commands = [
    { command: "touch denied.txt", description: "Create denied.txt" },
    { command: "touch allowed.txt", description: "Create allowed.txt" },
    { command: "touch always.txt", description: "Create always.txt" },
    { command: "touch always.txt", description: "Repeat always.txt" },
  ];
  let providerCall = 0;
  const provider = await startMockProvider((_request, res) => {
    const current = providerCall++;
    openSse(res);
    if (current % 2 === 0) {
      const args = JSON.stringify(commands[Math.floor(current / 2)]);
      for (const frame of toolCallChunks(`call_bash_${current}`, "bash", args, 3)) res.write(frame);
      res.write(finishChunk("tool_calls"));
    } else {
      res.write(textChunk("Tool completed."));
      res.write(finishChunk());
    }
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());

  const store = new SessionStore(":memory:");
  t.after(() => store.close());
  const config = ConfigSchema.parse({ ...mockConfig(provider.baseURL), session: { tool_output: "full" } });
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
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  await setup.flush();

  const submit = async (prompt: string) => {
    await act(async () => {
      await setup.mockInput.pasteBracketedText(prompt);
      setup.mockInput.pressEnter();
    });
  };
  const waitForPermission = async () => {
    await setup.waitForFrame((frame) => frame.includes("Permission · bash"));
  };
  const waitForIdle = async () => {
    await setup.waitForFrame((frame) => frame.includes("ready"));
  };

  await submit("deny the shell command");
  await waitForPermission();
  await act(async () => setup.mockInput.typeText("n"));
  await waitForIdle();
  assert.equal(existsSync(join(root, "denied.txt")), false, "denied shell command is not executed");

  await submit("allow the shell command");
  await waitForPermission();
  await act(async () => setup.mockInput.typeText("y"));
  await waitForIdle();
  assert.equal(existsSync(join(root, "allowed.txt")), true, "allowed shell command is executed");

  await submit("always allow this shell command");
  await waitForPermission();
  await act(async () => setup.mockInput.typeText("a"));
  await waitForIdle();
  assert.equal(existsSync(join(root, "always.txt")), true, "always-approved shell command is executed");

  await submit("repeat the always-approved shell command");
  await setup.waitForFrame((frame) => frame.includes("Tool completed."));
  await waitForIdle();
  assert.equal(existsSync(join(root, "always.txt")), true);
  assert.equal(providerCall, 8, "all four tool calls receive their result and a final model response");
  assert.doesNotMatch(stripAnsi(setup.captureCharFrame()), /Permission · bash/, "the repeated approved command does not reopen the prompt");
});
