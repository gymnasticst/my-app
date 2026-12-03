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
import { VERSION, BRAND } from "../src/brand.js";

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
    clipboard: { read: async () => undefined, write: async () => undefined, dispose: async () => undefined },
  };

  const renderApp = async (initialSessionId?: string, width = 120, height = 40, updateCheck?: Promise<{ currentVersion: string; latestVersion: string; updateAvailable: boolean } | undefined>) => {
    const setup = await testRender(
      () => createComponent(SolidTuiApp, { ...appProps, initialSessionId, updateCheck }),
      { width, height },
    );
    try {
      await setup.renderOnce();
      if (updateCheck) {
        await Promise.resolve();
        await setup.renderOnce();
      }
      assert.equal(setup.renderer.isDestroyed, false);
      setup.renderer.currentRenderBuffer.withBuffers((cells) => {
        assert.ok(Array.from(cells.char).some((value) => value > 0));
      });
      if (!initialSessionId && !updateCheck) {
        let homeText = "";
        setup.renderer.currentRenderBuffer.withBuffers((cells) => {
          homeText = Array.from(cells.char, (value) => value > 0 ? String.fromCharCode(value & 0xffff) : " ").join("");
        });
        assert.ok(homeText.includes("CodeAgent") && homeText.includes("v" + VERSION), "Home must show the actual package version: " + JSON.stringify(homeText));
        assert.ok(homeText.includes("GitHub") && homeText.includes(BRAND.website.replace("https://", "")), "Home must label and show the source repository: " + JSON.stringify(homeText));
        assert.doesNotMatch(homeText, /█▀▀▀|█___|▀▀▀▀/, "Home must not render the legacy ASCII logo");
        assert.doesNotMatch(
          homeText,
          /AI coding agent for your terminal|Start a task/,
          "Home must not regress to the legacy welcome-screen copy",
        );
        assert.equal(
          setup.renderer.currentFocusedRenderable?.constructor.name,
          "TextareaRenderable",
          "the mounted Home composer must own terminal focus",
        );
        const focused = setup.renderer.currentFocusedRenderable as { focused?: boolean; isDestroyed?: boolean } | null;
        assert.equal(focused?.focused, true, "focused textarea must be active");
        assert.equal(focused?.isDestroyed, false, "focused textarea must still be mounted");
      }
      if (updateCheck) {
        let dialogText = "";
        setup.renderer.currentRenderBuffer.withBuffers((cells) => {
          dialogText = Array.from(cells.char, (value) => value > 0 ? String.fromCharCode(value & 0xffff) : " ").join("");
        });
        assert.match(dialogText, /Update available/, "an outdated installation must open the update dialog");
        assert.match(dialogText, /Update now/, "the update dialog must offer an explicit update action");
        assert.match(dialogText, /Later/, "the update dialog must offer a defer action");
      }
    } finally {
      setup.renderer.destroy();
    }
  };

  try {
    await renderApp();
    await renderApp(undefined, 40, 20);
    await renderApp(undefined, 120, 40, Promise.resolve({ currentVersion: "0.20.0", latestVersion: "0.21.0", updateAvailable: true }));
    const session = store.createSession({ directory, title: "Solid route smoke", agent: "build" });
    store.appendMessage({
      id: "smoke-user-message",
      sessionId: session.id,
      role: "user",
      parts: [{ type: "text", text: "Inspect the current implementation" }],
      createdAt: Date.now(),
    });
    store.appendMessage({
      id: "smoke-assistant-message",
      sessionId: session.id,
      role: "assistant",
      agent: "build",
      model: "test/model",
      parts: [
        { type: "reasoning", text: "I should inspect the implementation before reporting." },
        {
          type: "text",
          text: "## Inspection\n\nI will inspect the source.\n\n| Check | Result |\n| --- | --- |\n| Build | Ready |\n\n```ts\nconst ready = true;\n```",
        },
        {
          type: "tool",
          callId: "smoke-read-call",
          name: "read",
          input: { filePath: "src/main.ts" },
          status: "completed",
          output: "export const ready = true;",
        },
      ],
      createdAt: Date.now(),
    });
    await renderApp(session.id);
    await renderApp(session.id, 40, 20);
  } finally {
    await services.dispose();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
