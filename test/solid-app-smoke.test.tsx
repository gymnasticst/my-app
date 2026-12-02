import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/solid";
import { createComponent } from "@opentui/solid";
import { loadConfig } from "../src/core/config/loader.js";
import { ProviderRegistry } from "../src/core/providers/registry.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { loadAgents } from "../src/core/agent/agents.js";
import { createSolidTuiServices } from "../src/tui/solid/bootstrap.js";
import { SolidTuiApp } from "../src/tui/solid/app.js";

test("Solid TUI root mounts against the real CodeAgent runtime services", async () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-solid-tui-"));
  const loaded = loadConfig({ directory });
  const config = loaded.config;
  const store = new SessionStore(":memory:");
  const snapshots = new SnapshotStore(store);
  const providers = new ProviderRegistry(config);
  const services = await createSolidTuiServices({
    config,
    loaded,
    directory,
    store,
    snapshots,
    providers,
  });
  const appProps = {
    directory,
    config,
    store,
    snapshots,
    providers,
    agents: loadAgents(config, directory),
    initialAgent: "build",
    initialTheme: "default",
    git: { isRepo: false, root: directory, status: "clean", changedFiles: [], recentCommits: [] },
    agentRuntime: services.runtime,
    permissionQueue: services.permissionQueue,
  };

  const renderApp = async (initialSessionId: string | undefined, expectedText: string) => {
    const setup = await testRender(
      () => createComponent(SolidTuiApp, { ...appProps, initialSessionId }),
      { width: 120, height: 40 },
    );
    try {
      await setup.renderOnce();
      assert.equal(setup.renderer.isDestroyed, false);
      setup.renderer.currentRenderBuffer.withBuffers((cells) => {
        const rendered = Array.from(cells.char)
          .filter((value) => value > 0)
          .map((value) => String.fromCodePoint(value))
          .join("");
        assert.ok(rendered.includes(expectedText), `Expected rendered TUI to contain "${expectedText}", got "${rendered.slice(0, 1000)}"`);
      });
    } finally {
      setup.renderer.destroy();
    }
  };

  try {
    await renderApp(undefined, "Start a task");
    const session = store.createSession({ directory, title: "Solid route smoke", agent: "build" });
    await renderApp(session.id, "Solid route smoke");
  } finally {
    await services.dispose();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
