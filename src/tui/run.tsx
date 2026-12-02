/** @jsxImportSource @opentui/solid */
import { resolve } from "node:path";
import { appendFileSync } from "node:fs";
import { CliRenderEvents, createCliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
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
  const debugInputLog = process.env.CODEAGENT_DEBUG_TUI_LOG;
  const traceInput = (label: string, value: unknown) => {
    if (process.env.CODEAGENT_DEBUG_TUI === "1" && debugInputLog) {
      appendFileSync(debugInputLog, label + " " + JSON.stringify(value) + "\n", { mode: 0o600 });
    }
  };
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
  let debugInputTimer: ReturnType<typeof setInterval> | undefined;

  try {
    // Start the backend before creating the Solid root. OpenTUI's Solid renderer
    // mounts one root per render() call; mutating a signal created outside that
    // root is not a reliable way to bootstrap the application tree.
    const initialized = await createSolidTuiServices({
      config,
      loaded,
      directory,
      store,
      snapshots,
      providers,
    });
    services = initialized;

    renderer = await createCliRenderer({
      exitOnCtrlC: false,
      useMouse: true,
      targetFps: 30,
      maxFps: 60,
    });
    if (process.env.CODEAGENT_DEBUG_TUI === "1") {
      const requestRender = renderer.requestRender.bind(renderer);
      renderer.requestRender = () => {
        traceInput("renderer-request", { frameId: renderer?.frameId, scheduler: renderer?.getSchedulerState() });
        requestRender();
      };
      traceInput("startup", { stdinTTY: process.stdin.isTTY, stdoutTTY: process.stdout.isTTY, raw: process.stdin.isRaw, focused: renderer.currentFocusedRenderable?.constructor.name ?? "none" });
      let debugInputCount = 0;
      let debugFrameId = renderer.frameId;
      let tracedRenderable: any;
      debugInputTimer = setInterval(() => {
        const focused = renderer?.currentFocusedRenderable as any;
        if (focused && focused !== tracedRenderable) {
          tracedRenderable = focused;
          const context = focused._ctx;
          traceInput("focus-context", { renderable: focused.constructor.name, id: focused.id, x: focused.x, y: focused.y, width: focused.width, height: focused.height, focused: focused.focused, sameRenderer: context === renderer, context: context?.constructor?.name, requestRender: String(context?.requestRender).slice(0, 240) });
          const original = focused.requestRender.bind(focused);
          focused.requestRender = () => {
            traceInput("renderable-request", { frameId: renderer?.frameId, context: context?.constructor?.name });
            original();
          };
          if (context && typeof context.requestRender === "function") {
            const contextRequest = context.requestRender.bind(context);
            context.requestRender = () => {
              traceInput("context-request", { frameId: renderer?.frameId, sameRenderer: context === renderer });
              contextRequest();
            };
          }
        }
        if (renderer && renderer.frameId !== debugFrameId) {
          debugFrameId = renderer.frameId;
          let renderedText = "";
          renderer.currentRenderBuffer.withBuffers((cells) => {
            renderedText = Array.from(cells.char, (value) => value > 0 ? String.fromCodePoint(value & 0xffff) : " ").join("");
          });
          traceInput("frame", { frameId: debugFrameId, scheduler: renderer.getSchedulerState(), renderedText });
        }
        const events = renderer?.getDebugInputs() ?? [];
        if (events.length > debugInputCount) {
          traceInput("parsed", events.slice(debugInputCount));
          debugInputCount = events.length;
        }
      }, 50);
      renderer._internalKeyInput.onInternal("keypress", (event) => {
        traceInput("internal-dispatch", { name: event.name, sequence: event.sequence, focused: renderer?.currentFocusedRenderable?.constructor.name ?? "none" });
      });
      renderer.keyInput.prependListener("keypress", (event) => {
        const focused = renderer?.currentFocusedRenderable?.constructor.name ?? "none";
        traceInput("global-before", { name: event.name, sequence: event.sequence, raw: event.raw, ctrl: event.ctrl, shift: event.shift, option: event.option, defaultPrevented: event.defaultPrevented, propagationStopped: event.propagationStopped, focused });
      });
    }

    await render(
      () => (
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
          agentRuntime={initialized.runtime}
          permissionQueue={initialized.permissionQueue}
        />
      ),
      renderer,
    );
    // Keep the OpenTUI frame scheduler live while the Solid tree handles bursty input updates.
    renderer.start();
    if (process.env.CODEAGENT_DEBUG_TUI === "1") {
      renderer.keyInput.on("keypress", (event) => {
        traceInput("global-after", { name: event.name, sequence: event.sequence, raw: event.raw, ctrl: event.ctrl, shift: event.shift, option: event.option, defaultPrevented: event.defaultPrevented, propagationStopped: event.propagationStopped, focused: renderer?.currentFocusedRenderable?.constructor.name ?? "none" });
      });
    }

    await new Promise<void>((resolveExit) => {
      if (renderer!.isDestroyed) {
        resolveExit();
        return;
      }
      renderer!.once(CliRenderEvents.DESTROY, resolveExit);
    });
    await renderer.closed;
  } catch (error) {
    const diagnostics = process.env.CODEAGENT_DEBUG_TUI === "1" && error instanceof Error
      ? "\n" + error.stack + "\n" + Object.getOwnPropertyNames(error)
        .map((key) => key + ": " + String((error as Error & Record<string, unknown>)[key]))
        .join("\n")
      : "";
    process.stderr.write(`TUI failed: ${errorMessage(error)}${diagnostics}\n`);
    exitCode = 1;
  } finally {
    if (debugInputTimer) clearInterval(debugInputTimer);
    if (renderer && !renderer.isDestroyed) renderer.destroy();
    if (renderer) await renderer.closed.catch(() => undefined);
    await services?.dispose();
    store.close();
  }

  return exitCode;
}
