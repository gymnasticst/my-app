/** @jsxImportSource @opentui/solid */
import { resolve } from "node:path";
import { CliRenderEvents, createCliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createSignal, Show } from "solid-js";
import { loadConfig, readSettings } from "../core/config/loader.js";
import { SessionStore } from "../core/session/db.js";
import { SnapshotStore } from "../core/session/snapshots.js";
import { ProviderRegistry } from "../core/providers/registry.js";
import { loadAgents } from "../core/agent/agents.js";
import { getGitInfo } from "../util/git.js";
import { errorMessage } from "../util/errors.js";
import { getTheme } from "./themes.js";
import { VERSION } from "../brand.js";
import { checkForUpdates } from "../util/update-check.js";
import { createSolidTuiServices } from "./solid/bootstrap.js";
import { SolidTuiApp } from "./solid/app.js";

export interface TuiOptions {
  directory: string;
  model?: string;
  agent?: string;
  sessionId?: string;
  continueSession?: boolean;
  theme?: string;
}

export async function runTui(options: TuiOptions): Promise<number> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      "CodeAgent TUI needs an interactive terminal.\nRun `ca run \"<prompt>\"` for non-interactive use.\n",
    );
    return 2;
  }

  const directory = resolve(options.directory);
  const loaded = loadConfig({ directory });
  const config = loaded.config;
  const store = new SessionStore();
  const snapshots = new SnapshotStore(store);
  const providers = new ProviderRegistry(config);
  const agents = loadAgents(config, directory);
  const git = await getGitInfo(directory);

  let sessionId = options.sessionId;
  if (!sessionId && options.continueSession) {
    sessionId = store.listSessions({ directory, limit: 1 })[0]?.id;
  }
  if (sessionId && !store.getSession(sessionId)) {
    process.stderr.write(`Session ${sessionId} not found — starting a new one.\n`);
    sessionId = undefined;
  }
  const session = sessionId ? store.getSession(sessionId) : undefined;

  const settings = readSettings();
  const updateSettings = settings.updates;
  const updateCheckEnabled =
    !updateSettings ||
    typeof updateSettings !== "object" ||
    Array.isArray(updateSettings) ||
    (updateSettings as Record<string, unknown>).check !== false;
  const updateCheck = updateCheckEnabled ? checkForUpdates(VERSION) : undefined;
  const settingsTheme = typeof settings.theme === "string" ? settings.theme : undefined;
  const themeName = options.theme ?? settingsTheme ?? config.theme ?? "codeagent";
  const initialModel = options.model ?? session?.model ?? config.model;
  const initialAgent = options.agent ?? session?.agent ?? config.default_agent ?? "build";

  let exitCode = 0;
  let renderer: Awaited<ReturnType<typeof createCliRenderer>> | undefined;
  let services: Awaited<ReturnType<typeof createSolidTuiServices>> | undefined;

  try {
    renderer = await createCliRenderer({
      exitOnCtrlC: false,
      useMouse: true,
      targetFps: 30,
      maxFps: 60,
    });
    const [readyServices, setReadyServices] = createSignal<Awaited<ReturnType<typeof createSolidTuiServices>>>();

    await render(
      () => (
        <Show
          when={readyServices()}
          fallback={
            <box flexDirection="column" paddingLeft={2} paddingTop={1}>
              <text>Starting CodeAgent…</text>
              <text>Initializing agent runtime, providers and MCP tools</text>
            </box>
          }
        >
          <SolidTuiApp
            directory={directory}
            config={config}
            store={store}
            snapshots={snapshots}
            providers={providers}
            agents={agents}
            initialSessionId={session?.id}
            initialModel={initialModel}
            initialAgent={initialAgent}
            initialTheme={getTheme(themeName).name}
            git={git}
            updateCheck={updateCheck}
            agentRuntime={readyServices()!.runtime}
            permissionQueue={readyServices()!.permissionQueue}
          />
        </Show>
      ),
      renderer,
    );

    services = await createSolidTuiServices({
      config,
      loaded,
      directory,
      store,
      snapshots,
      providers,
    });
    setReadyServices(services);

    await new Promise<void>((resolveExit) => {
      if (renderer!.isDestroyed) {
        resolveExit();
        return;
      }
      renderer!.once(CliRenderEvents.DESTROY, resolveExit);
    });
    await renderer.closed;
  } catch (error) {
    process.stderr.write(`TUI failed: ${errorMessage(error)}\n`);
    exitCode = 1;
  } finally {
    if (renderer && !renderer.isDestroyed) renderer.destroy();
    if (renderer) await renderer.closed.catch(() => undefined);
    await services?.dispose();
    store.close();
  }

  return exitCode;
}
