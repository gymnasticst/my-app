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

  const renderApp = async (initialSessionId?: string) => {
    const setup = await testRender(
      () => createComponent(SolidTuiApp, { ...appProps, initialSessionId }),
      { width: 120, height: 40 },
    );
    try {
      await setup.renderOnce();
      assert.equal(setup.renderer.isDestroyed, false);
      setup.renderer.currentRenderBuffer.withBuffers((cells) => {
        assert.ok(Array.from(cells.char).some((value) => value > 0));
      });

      if (!initialSessionId) {
        assert.equal(
          setup.renderer.currentFocusedRenderable?.constructor.name,
          "TextareaRenderable",
          "the mounted Home composer must own terminal focus before input is sent",
        );
        const stoppedKeys: Array<{ name: string; sequence: string; stack?: string }> = [];
        setup.renderer.keyInput.prependListener("keypress", (event) => {
          const stop = event.stopPropagation.bind(event);
          event.stopPropagation = () => {
            stoppedKeys.push({ name: event.name, sequence: event.sequence, stack: new Error().stack });
            stop();
          };
        });
        const focused = setup.renderer.currentFocusedRenderable as { focused?: boolean; isDestroyed?: boolean } | null;
        assert.equal(focused?.focused, true, "focused textarea must be active");
        assert.equal(focused?.isDestroyed, false, "focused textarea must still be mounted");

        // testRender constructs a renderer without running terminal setup.
        // Production createCliRenderer() runs setupTerminal() before input is read.
        await setup.renderer.setupTerminal();

        // mockInput writes to the test renderer's stdin. Pump the renderer after
        // each injection so the native parser and the retained tree both advance.
        const flushInput = async () => {
          await setup.renderOnce();
          await setup.flush();
        };

        await setup.mockInput.typeText("typed input");
        await flushInput();
        assert.deepEqual(stoppedKeys, [], "printable input must not be swallowed by global keyboard handlers");
        assert.match(setup.captureCharFrame(), /typed input/);

        await setup.mockInput.pasteBracketedText(" pasted text");
        await flushInput();
        assert.match(setup.captureCharFrame(), /typed input pasted text/);

        setup.mockInput.pressKey("p", { ctrl: true });
        await flushInput();
        assert.match(setup.captureCharFrame(), /Command palette/);

        setup.mockInput.pressKey("ESCAPE");
        await flushInput();
        assert.doesNotMatch(setup.captureCharFrame(), /Command palette/);
        assert.match(setup.captureCharFrame(), /typed input pasted text/);
      }
    } finally {
      setup.renderer.destroy();
    }
  };

  try {
    await renderApp();
    const session = store.createSession({ directory, title: "Solid route smoke", agent: "build" });
    await renderApp(session.id);
  } finally {
    await services.dispose();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
