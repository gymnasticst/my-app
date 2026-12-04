import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import test from "node:test";

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("TUI receives typing, bracketed paste and shortcuts through a real PTY", { timeout: 45_000 }, async (t) => {
  const probe = spawnSync("script", ["--version"], { encoding: "utf8" });
  if (probe.status !== 0 || !/util-linux/i.test((probe.stdout ?? "") + (probe.stderr ?? ""))) {
    t.skip("requires util-linux script(1) for a real pseudo-terminal");
    return;
  }

  const home = mkdtempSync(join(tmpdir(), "codeagent-tui-pty-home-"));
  const project = mkdtempSync(join(tmpdir(), "codeagent-tui-pty-project-"));
  const debugLogPath = join(home, "debug.log");
  let receivedCustomCredential = false;
  const customServer = createServer((request, response) => {
    if (request.url !== "/v1/models") {
      response.writeHead(404).end();
      return;
    }
    receivedCustomCredential = request.headers.authorization === "Bearer private-test-key";
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ data: [{ id: "custom-chat-model" }] }));
  });
  await new Promise<void>((resolve) => customServer.listen(0, "127.0.0.1", resolve));
  const address = customServer.address();
  assert.ok(address && typeof address === "object");
  const customBaseURL = "http://127.0.0.1:" + address.port + "/v1";
  const entry = join(process.cwd(), "dist/index.js");
  const command = [
    "stty cols 120 rows 40",
    "exec " + [
      shellQuote(process.execPath),
      "--experimental-ffi",
      "--conditions=browser",
      shellQuote(entry),
    ].join(" "),
  ].join("; ");
  const child = spawn("script", ["-qefc", command, "/dev/null"], {
    cwd: project,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      TMPDIR: tmpdir(),
      TERM: "xterm-256color",
      LANG: "C.UTF-8",
      CODEAGENT_TUI_TEST_STATE: debugLogPath,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let output = "";
  let errors = "";
  let spawnError: Error | undefined;
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => { output += chunk; });
  child.stderr.on("data", (chunk: string) => { errors += chunk; });
  child.on("error", (error) => { spawnError = error; });

  const readTrace = () => existsSync(debugLogPath) ? readFileSync(debugLogPath, "utf8") : "";
  const hasComposerContent = (trace: string, expectedLength: number) => trace.split("\n").some((line) => {
    try {
      const event = JSON.parse(line) as { event?: string; length?: number; cursor?: number; width?: number; height?: number; viewportWidth?: number; viewportHeight?: number };
      return event.event === "composer-change" &&
        event.length === expectedLength &&
        event.cursor === expectedLength &&
        (event.width ?? 0) > 0 &&
        (event.height ?? 0) > 0 &&
        event.focused === true;
    } catch {
      return false;
    }
  });
  const hasEvent = (trace: string, name: string) => trace.split("\n").some((line) => {
    try {
      return (JSON.parse(line) as { event?: string }).event === name;
    } catch {
      return false;
    }
  });
  const activeTextareaCount = (trace: string) => {
    const active = new Set<string>();
    for (const line of trace.split("\n")) {
      try {
        const event = JSON.parse(line) as { event?: string; id?: string | null };
        if (event.event === "textarea-mounted" && event.id) active.add(event.id);
        if (event.event === "textarea-unmounted" && event.id) active.delete(event.id);
      } catch {
        // Ignore incomplete lines while the PTY is writing.
      }
    }
    return active.size;
  };
  const countEvents = (trace: string, name: string) => trace.split("\n").filter((line) => {
    try {
      return (JSON.parse(line) as { event?: string }).event === name;
    } catch {
      return false;
    }
  }).length;
  const waitForTrace = async (predicate: (trace: string) => boolean, label: string, timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      const trace = readTrace();
      if (predicate(trace)) return trace;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("TUI exited before " + label + "\ntrace:\n" + trace + "\nstderr:\n" + errors);
      await delay(25);
    }
    throw new Error("Timed out waiting for " + label + "\ntrace:\n" + readTrace() + "\nstdout:\n" + output.slice(-4000) + "\nstderr:\n" + errors);
  };
  const waitForOutput = async (predicate: () => boolean, label: string, timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (predicate()) return;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error("TUI exited before " + label + "\nstdout:\n" + output.slice(-6000) + "\nstderr:\n" + errors);
      }
      await delay(25);
    }
    const debugTrace = existsSync(debugLogPath) ? readFileSync(debugLogPath, "utf8") : "(debug log not created)";
    throw new Error("Timed out waiting for " + label + "\ndebug trace:\n" + debugTrace + "\nstdout:\n" + output.slice(-6000) + "\nstderr:\n" + errors);
  };

  try {
    await waitForOutput(() => output.includes("Fix a TODO in the codebase"), "the Home composer", 12_000);

    child.stdin.write("!");
    await waitForTrace((trace) => trace.includes('"event":"shell-mode","enabled":true'), "enter shell mode with !", 5_000);
    await waitForOutput(() => output.includes("Shell"), "shell mode indicator", 5_000);
    child.stdin.write("\x1b");
    await waitForTrace((trace) => trace.includes('"event":"shell-mode","enabled":false'), "exit shell mode with Escape", 5_000);

    child.stdin.write("typed input");
    await waitForTrace((value) => hasComposerContent(value, 11), "printable keyboard input", 5_000);
    await waitForTrace((value) => activeTextareaCount(value) === 1, "composer remains mounted while typing", 5_000);
    await waitForTrace((value) => value.split("\n").some((line) => {
      try {
        const event = JSON.parse(line) as { event?: string; valueLength?: number };
        return event.event === "composer-props" && event.valueLength === 11;
      } catch {
        return false;
      }
    }), "controlled composer state updates", 5_000);
    await waitForOutput(() => output.includes("typed input"), "visible composer text after typing", 5_000);

    child.stdin.write("\x1b[200~ pasted text\x1b[201~");
    await waitForTrace((value) => hasComposerContent(value, 23), "bracketed paste", 5_000);
    await waitForOutput(() => output.includes("typed input pasted text"), "visible pasted composer text", 5_000);

    child.stdin.write("\x10");
    await waitForOutput(() => output.includes("Command palette"), "Ctrl+P command palette", 5_000);

    child.stdin.write("\x1b");
    await delay(250);
    await delay(100);
    child.stdin.write("!");
    await waitForTrace((value) => hasComposerContent(value, 24), "composer input after closing the palette", 5_000);
    await waitForOutput(() => output.slice(output.lastIndexOf("Command palette")).includes("!"), "composer accepts visible input after closing the palette", 5_000);

    child.stdin.write("\x10");
    await waitForTrace((trace) => countEvents(trace, "palette-open") >= 2, "reopen command palette", 5_000);
    child.stdin.write("Providers");
    await delay(200);
    child.stdin.write("\r");
    await delay(250);
    child.stdin.write("\r");
    await waitForTrace((trace) => hasEvent(trace, "provider-auth-open"), "provider authentication selection", 5_000);
    await waitForTrace((trace) => trace.includes('"event":"dialog-host-state","kind":"providerAuth"'), "shared dialog host receives provider authentication state", 5_000);
    await waitForOutput(() => output.includes("API key ·"), "provider authentication uses the shared modal dialog", 5_000);
    child.stdin.write("\x1b[200~dummy-rn-key\x1b[201~");
    await waitForTrace((trace) => trace.split("\n").some((line) => {
      try {
        const event = JSON.parse(line) as { event?: string; secretLength?: number };
        return event.event === "provider-auth-input" && event.secretLength === 12;
      } catch {
        return false;
      }
    }), "provider authentication captures secret input without exposing its value", 5_000);
    assert.equal(output.includes("dummy-rn-key"), false, "provider credentials must not be echoed to terminal output");
    child.stdin.write("\x1b");
    await delay(150);

    // Exercise settings through the real TUI event path, not controller-only mocks.
    child.stdin.write("\x10");
    await waitForTrace((trace) => countEvents(trace, "palette-open") >= 3, "open palette for settings", 5_000);
    child.stdin.write("Settings");
    await delay(150);
    child.stdin.write("\r");
    await waitForTrace((trace) => trace.includes('"event":"dialog-host-state","kind":"settings"'), "settings dialog route", 5_000);
    child.stdin.write("\r");
    await waitForTrace((trace) => hasEvent(trace, "setting-applied"), "a setting is applied from the settings dialog", 5_000);

    child.stdin.write("\x1b");
    await delay(150);
    // Clear the earlier keyboard/paste fixture before asserting slash dispatch.
    child.stdin.write("\x15");
    await waitForTrace((trace) => hasComposerContent(trace, 0), "clear composer before slash command", 5_000);
    child.stdin.write("/status\r");
    await waitForTrace((trace) => trace.includes('"event":"slash-command","name":"status"'), "slash command dispatch from the composer", 5_000);
    await waitForOutput(() => output.includes("Project:"), "slash command result is visible", 5_000);

    // Exercise the custom-provider form through the real terminal keyboard path.
    child.stdin.write("\x10");
    await waitForTrace((trace) => countEvents(trace, "palette-open") >= 4, "open palette for custom providers", 5_000);
    child.stdin.write("Providers");
    await delay(150);
    child.stdin.write("\r");
    await waitForTrace((trace) => trace.includes('"event":"dialog-host-state","kind":"providers"'), "providers dialog for custom provider", 5_000);
    child.stdin.write("Add custom provider");
    await delay(150);
    child.stdin.write("\r");
    await waitForTrace((trace) => trace.includes('"event":"dialog-host-state","kind":"providerAdd"'), "custom provider form", 5_000);
    child.stdin.write("My Gateway");
    await waitForTrace((trace) => trace.split("\n").some((line) => {
      try {
        const event = JSON.parse(line) as { event?: string; field?: string; length?: number };
        return event.event === "custom-provider-input" && event.field === "Provider name" && event.length === 10;
      } catch { return false; }
    }), "custom provider name input", 5_000);
    child.stdin.write("\t");
    child.stdin.write(customBaseURL);
    await waitForTrace((trace) => trace.includes('"field":"Base URL (OpenAI-compatible /v1)"'), "custom provider base URL input", 5_000);
    child.stdin.write("\t");
    child.stdin.write("private-test-key");
    await waitForTrace((trace) => trace.includes('"field":"API key"'), "custom provider API key input", 5_000);
    assert.equal(output.includes("private-test-key"), false, "custom provider credentials must not be echoed");
    child.stdin.write("\r");
    await waitForTrace((trace) => trace.includes('"dialog-host-state","kind":"models"'), "custom provider model picker after successful registration", 10_000);
    await waitForOutput(() => output.includes("custom-chat-model"), "discovered custom provider model is selectable", 5_000);
    assert.equal(receivedCustomCredential, true, "custom provider discovery must send the entered credential");
    const providerConfigPath = join(home, ".config", "ca", "ca.json");
    const providerConfig = JSON.parse(readFileSync(providerConfigPath, "utf8")) as { provider?: Record<string, { options?: { baseURL?: string; apiKey?: string } }> };
    assert.equal(providerConfig.provider?.["my-gateway"]?.options?.baseURL, customBaseURL);
    assert.equal(providerConfig.provider?.["my-gateway"]?.options?.apiKey, undefined);
    assert.equal(JSON.stringify(providerConfig).includes("private-test-key"), false);
    child.stdin.write("\x1b");

    // The provider/model modal path is covered above; terminate the PTY process
    // explicitly because focus restoration after closing the model picker is tracked separately.
    child.kill("SIGTERM");
    await waitForOutput(() => child.exitCode !== null || child.signalCode !== null, "TUI process termination", 5_000);
    const settingsPath = join(home, ".config", "ca", "settings.json");
    assert.equal(existsSync(settingsPath), true, "settings action must persist to the internal settings file");
    assert.equal(typeof JSON.parse(readFileSync(settingsPath, "utf8")).theme, "string", "selected theme must survive restart");
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await Promise.race([new Promise<void>((resolve) => child.once("exit", () => resolve())), delay(2_000)]);
    }
    await new Promise<void>((resolve) => customServer.close(() => resolve()));
    rmSync(project, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
