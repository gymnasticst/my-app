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

test("TUI receives typing, bracketed paste and shortcuts through a real PTY", { timeout: 120_000 }, async (t) => {
  const probe = spawnSync("script", ["--version"], { encoding: "utf8" });
  if (probe.status !== 0 || !/util-linux/i.test((probe.stdout ?? "") + (probe.stderr ?? ""))) {
    t.skip("requires util-linux script(1) for a real pseudo-terminal");
    return;
  }

  const home = mkdtempSync(join(tmpdir(), "codeagent-tui-pty-home-"));
  const project = mkdtempSync(join(tmpdir(), "codeagent-tui-pty-project-"));
  const debugLogPath = join(home, "debug.log");
  let receivedCustomCredential = false;
  let receivedBackupCredential = false;
  const chatRequests: Array<{ provider: string; authorized: boolean; model: string; messages: string }> = [];
  let rejectNextChat = false;
  const customServer = createServer((request, response) => {
    const catalogs: Record<string, { key: string; model: string }> = {
      "/v1/models": { key: "private-test-key", model: "custom-chat-model" },
      "/backup/v1/models": { key: "backup-test-key", model: "backup-chat-model" },
    };
    const catalog = request.url ? catalogs[request.url] : undefined;
    if (request.method === "GET" && catalog) {
      const authorized = request.headers.authorization === "Bearer " + catalog.key;
      if (request.url === "/v1/models") receivedCustomCredential = authorized;
      if (request.url === "/backup/v1/models") receivedBackupCredential = authorized;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: catalog.model }] }));
      return;
    }
    const provider = request.url === "/v1/chat/completions"
      ? "my-gateway"
      : request.url === "/backup/v1/chat/completions" ? "backup-gateway" : undefined;
    if (request.method === "POST" && provider) {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const expectedKey = provider === "my-gateway" ? "private-test-key" : "backup-test-key";
        const parsed = JSON.parse(body) as { model?: string; messages?: Array<{ content?: string }> };
        chatRequests.push({
          provider,
          authorized: request.headers.authorization === "Bearer " + expectedKey,
          model: parsed.model ?? "",
          messages: JSON.stringify(parsed.messages ?? []),
        });
        if (rejectNextChat) {
          rejectNextChat = false;
          response.writeHead(401, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: { message: "401 Unauthorized: deliberate recovery test" } }));
          return;
        }
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        const answer = provider === "my-gateway" ? "provider-roundtrip-ok" : "backup-provider-roundtrip-ok";
        response.write("data: " + JSON.stringify({
          choices: [{ index: 0, delta: { content: answer }, finish_reason: null }],
        }) + "\n\n");
        response.write("data: " + JSON.stringify({
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        }) + "\n\n");
        response.end("data: [DONE]\n\n");
      });
      return;
    }
    response.writeHead(404).end();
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
    await delay(150);

    // Register a second connected provider so restart coverage verifies both
    // discovery and an actual provider switch, not just a single-provider path.
    child.stdin.write("\x10");
    await waitForTrace((trace) => countEvents(trace, "palette-open") >= 5, "open palette for second custom provider", 5_000);
    child.stdin.write("Providers");
    await delay(150);
    child.stdin.write("\r");
    await waitForTrace((trace) => trace.split("\n").filter((line) => line.includes('"event":"dialog-host-state","kind":"providers"')).length >= 2, "open provider list for second custom provider", 5_000);
    child.stdin.write("Add custom provider");
    await delay(100);
    child.stdin.write("\r");
    await waitForTrace((trace) => trace.split("\n").filter((line) => line.includes('"event":"dialog-host-state","kind":"providerAdd"')).length >= 2, "second custom provider form", 5_000);
    child.stdin.write("Backup Gateway");
    await waitForTrace((trace) => trace.includes('"field":"Provider name","length":14'), "second provider name input", 5_000);
    child.stdin.write("\t");
    child.stdin.write(customBaseURL.replace("/v1", "/backup/v1"));
    await waitForTrace((trace) => trace.includes('"field":"Base URL (OpenAI-compatible /v1)"'), "second provider base URL input", 5_000);
    child.stdin.write("\t");
    child.stdin.write("backup-test-key");
    await waitForTrace((trace) => trace.includes('"field":"API key"'), "second provider credential input", 5_000);
    child.stdin.write("\r");
    await waitForTrace((trace) => trace.split("\n").filter((line) => line.includes('"event":"dialog-host-state","kind":"models"')).length >= 2, "second provider model picker", 10_000);
    await waitForOutput(() => output.includes("backup-chat-model"), "second provider model discovery", 5_000);
    assert.equal(receivedBackupCredential, true, "second provider discovery must send its own credential");
    const providersAfterSetup = JSON.parse(readFileSync(providerConfigPath, "utf8")) as {
      provider?: Record<string, { options?: { baseURL?: string; apiKey?: string } }>;
    };
    assert.equal(providersAfterSetup.provider?.["backup-gateway"]?.options?.baseURL, customBaseURL.replace("/v1", "/backup/v1"));
    assert.equal(providersAfterSetup.provider?.["backup-gateway"]?.options?.apiKey, undefined);
    assert.equal(JSON.stringify(providersAfterSetup).includes("backup-test-key"), false);
    child.stdin.write("\x1b");

    // All interaction assertions are complete; terminate the PTY process explicitly.
    child.kill("SIGTERM");
    await waitForOutput(() => child.exitCode !== null || child.signalCode !== null, "TUI process termination", 5_000);
    const credentialDatabasePath = join(home, ".local", "share", "ca", "ca.db");
    assert.equal(existsSync(credentialDatabasePath), true, "Provider Core credentials must persist under XDG_DATA_HOME");
    // Restart with the same HOME: the custom provider and its credential must
    // remain visible, selectable and usable by the real agent request path.
    const restartTracePath = join(home, "restart-debug.log");
    const child2 = spawn("script", ["-qefc", command, "/dev/null"], {
      cwd: project,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: home,
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_DATA_HOME: join(home, ".local", "share"),
        TMPDIR: tmpdir(),
        TERM: "xterm-256color",
        LANG: "C.UTF-8",
        CODEAGENT_TUI_TEST_STATE: restartTracePath,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output2 = "";
    let errors2 = "";
    let spawnError2: Error | undefined;
    child2.stdout.setEncoding("utf8");
    child2.stderr.setEncoding("utf8");
    child2.stdout.on("data", (chunk: string) => { output2 += chunk; });
    child2.stderr.on("data", (chunk: string) => { errors2 += chunk; });
    child2.on("error", (error) => { spawnError2 = error; });
    const readTrace2 = () => existsSync(restartTracePath) ? readFileSync(restartTracePath, "utf8") : "";
    const waitForTrace2 = async (predicate: (trace: string) => boolean, label: string, timeoutMs: number) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (spawnError2) throw spawnError2;
        const trace = readTrace2();
        if (predicate(trace)) return trace;
        if (child2.exitCode !== null || child2.signalCode !== null) {
          throw new Error("Restarted TUI exited before " + label + "\ntrace:\n" + trace + "\nstderr:\n" + errors2);
        }
        await delay(25);
      }
      throw new Error("Timed out waiting for " + label + "\ntrace:\n" + readTrace2() + "\nstdout:\n" + output2.slice(-6000) + "\nstderr:\n" + errors2);
    };
    const waitForOutput2 = async (predicate: () => boolean, label: string, timeoutMs: number) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (spawnError2) throw spawnError2;
        if (predicate()) return;
        if (child2.exitCode !== null || child2.signalCode !== null) {
          throw new Error("Restarted TUI exited before " + label + "\nstdout:\n" + output2.slice(-6000) + "\nstderr:\n" + errors2);
        }
        await delay(25);
      }
      throw new Error("Timed out waiting for " + label + "\ntrace:\n" + readTrace2() + "\nstdout:\n" + output2.slice(-6000) + "\nstderr:\n" + errors2);
    };
    try {
      await waitForOutput2(() => output2.includes("Fix a TODO in the codebase"), "Home after TUI restart", 15_000);
      child2.stdin.write("\x10");
      await waitForTrace2((trace) => trace.includes('"event":"palette-open"'), "open provider palette after restart", 5_000);
      child2.stdin.write("Providers");
      await delay(150);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.includes('"event":"dialog-host-state","kind":"providers"'), "providers list after restart", 5_000);
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; ids?: string; connected?: string };
          const ids = event.ids?.split(",") ?? [];
          const connected = event.connected?.split(",") ?? [];
          return event.event === "provider-core-list" &&
            ids.includes("my-gateway") && ids.includes("backup-gateway") &&
            connected.includes("my-gateway") && connected.includes("backup-gateway");
        } catch { return false; }
      }), "Provider Core restores custom provider and active credential", 10_000);
      // Filter before asserting visibility because the built-in providers occupy
      // the first viewport rows in a normal terminal.
      child2.stdin.write("My Gateway");
      await waitForOutput2(() => output2.includes("My Gateway"), "previously connected custom provider is visible after restart", 10_000);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.includes('"event":"provider-core-select","providerID":"my-gateway"'), "select persisted custom provider", 5_000);
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; providerID?: string; connections?: number };
          return event.event === "provider-core-integrations" && event.providerID === "my-gateway" && event.connections > 0;
        } catch { return false; }
      }), "Provider Core reports a persisted active credential", 10_000);
      await waitForTrace2((trace) => trace.includes('"event":"dialog-host-state","kind":"models"'), "models for persisted provider", 10_000);
      await waitForOutput2(() => output2.includes("custom-chat-model"), "persisted provider model appears after restart", 5_000);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.includes('"event":"provider-model-applied","providerID":"my-gateway","modelID":"custom-chat-model","persist":true'), "select model from persisted provider", 10_000);
      child2.stdin.write("Say hello.");
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; length?: number; focused?: boolean };
          return event.event === "composer-change" && event.length === 10 && event.focused === true;
        } catch { return false; }
      }), "composer focus restored after model selection", 5_000);
      child2.stdin.write("\r");
      await waitForOutput2(() => output2.includes("provider-roundtrip-ok"), "real agent response from persisted provider", 20_000);
      await delay(250);
      assert.equal(chatRequests[0]?.provider, "my-gateway");
      assert.equal(chatRequests[0]?.authorized, true, "restarted provider request must use the persisted credential");
      assert.equal(chatRequests[0]?.model, "custom-chat-model", "restarted provider request must use the selected model");
      assert.match(chatRequests[0]?.messages ?? "", /Say hello\./, "the prompt must reach the selected provider");

      // Switch the same running TUI to a different connected provider and run
      // a second request against its own endpoint and credential.
      child2.stdin.write("\x10");
      await waitForTrace2((trace) => trace.split("\n").filter((line) => line.includes('"event":"palette-open"')).length >= 2, "reopen palette to switch provider", 5_000);
      child2.stdin.write("Providers");
      await delay(150);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.split("\n").filter((line) => line.includes('"event":"dialog-host-state","kind":"providers"')).length >= 2, "provider list for switching", 5_000);
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; ids?: string; connected?: string };
          return event.event === "provider-core-list" &&
            event.ids?.split(",").includes("backup-gateway") &&
            event.connected?.split(",").includes("backup-gateway");
        } catch { return false; }
      }), "second connected provider remains available for switching", 10_000);
      child2.stdin.write("Backup Gateway");
      await waitForOutput2(() => output2.includes("Backup Gateway"), "second connected provider is selectable", 5_000);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.includes('"event":"provider-core-select","providerID":"backup-gateway"'), "switch to second provider", 5_000);
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; providerID?: string; connections?: number };
          return event.event === "provider-core-integrations" && event.providerID === "backup-gateway" && event.connections > 0;
        } catch { return false; }
      }), "second provider has its own persisted credential", 10_000);
      await waitForTrace2((trace) => trace.split("\n").filter((line) => line.includes('"event":"dialog-host-state","kind":"models"')).length >= 2, "second provider model picker", 10_000);
      await waitForOutput2(() => output2.includes("backup-chat-model"), "second provider model is available", 5_000);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.includes('"event":"provider-model-applied","providerID":"backup-gateway","modelID":"backup-chat-model","persist":true'), "select model from second provider", 10_000);
      child2.stdin.write("Say hello again.");
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; length?: number; focused?: boolean };
          return event.event === "composer-change" && event.length === 16 && event.focused === true;
        } catch { return false; }
      }), "composer focus restored after switching provider", 5_000);
      child2.stdin.write("\r");
      await waitForOutput2(() => output2.includes("backup-provider-roundtrip-ok"), "real response from second provider", 20_000);
      assert.equal(chatRequests.length, 2, "both provider requests must reach their configured endpoints");
      assert.equal(chatRequests[1]?.provider, "backup-gateway");
      assert.equal(chatRequests[1]?.authorized, true, "provider switch must use the second provider credential");
      assert.equal(chatRequests[1]?.model, "backup-chat-model", "provider switch must use the second model");
      assert.match(chatRequests[1]?.messages ?? "", /Say hello again\./, "the second prompt must reach the second provider");

      // Disconnect through the slash-command path, reconnect through the real
      // provider auth dialog, then prove a rejected request does not poison the
      // next request in the same TUI process.
      child2.stdin.write("/disconnect backup-gateway\r");
      await waitForTrace2((trace) => trace.includes('"event":"slash-command","name":"disconnect"'), "disconnect provider from the composer", 5_000);
      const disconnectTrace = await waitForTrace2(
        (trace) => trace.includes('"event":"provider-disconnect-result"') || trace.includes('"event":"provider-disconnect-error"'),
        "Provider Core disconnect operation result",
        10_000,
      );
      assert.ok(
        disconnectTrace.includes('"event":"provider-disconnect-result","provider":"backup-gateway","disconnected":true'),
        "Provider Core must remove the active credential: " + disconnectTrace,
      );
      await waitForOutput2(() => output2.includes("Disconnected provider backup-gateway."), "provider disconnect result", 10_000);
      child2.stdin.write("\x10");
      await waitForTrace2((trace) => trace.split("\n").filter((line) => line.includes('"event":"palette-open"')).length >= 3, "open palette to reconnect provider", 5_000);
      child2.stdin.write("Providers");
      await delay(150);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.split("\n").filter((line) => line.includes('"event":"dialog-host-state","kind":"providers"')).length >= 3, "provider list after disconnect", 5_000);
      child2.stdin.write("Backup Gateway");
      await waitForOutput2(() => output2.includes("Backup Gateway"), "disconnected provider remains selectable", 5_000);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.includes('"event":"provider-auth-open","provider":"backup-gateway"'), "reconnect opens provider authentication", 5_000);
      await waitForOutput2(() => output2.includes("API key · backup-gateway"), "provider reauthentication dialog", 5_000);
      child2.stdin.write("backup-test-key");
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; secretLength?: number };
          return event.event === "provider-auth-input" && event.secretLength === 15;
        } catch { return false; }
      }), "new credential is entered for reconnect", 5_000);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.split("\n").filter((line) => line.includes('"event":"dialog-host-state","kind":"models"')).length >= 3, "models reload after reconnect", 10_000);
      await waitForOutput2(() => output2.includes("backup-chat-model"), "provider model available after reconnect", 5_000);
      child2.stdin.write("\r");
      await waitForTrace2((trace) => trace.split("\n").some((line) => line.includes('"event":"provider-model-applied","providerID":"backup-gateway","modelID":"backup-chat-model","persist":true')), "reselect model after reconnect", 10_000);

      rejectNextChat = true;
      child2.stdin.write("This request should be rejected.");
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; length?: number; focused?: boolean };
          return event.event === "composer-change" && event.length === 32 && event.focused === true;
        } catch { return false; }
      }), "composer accepts the request that will receive an authorization error", 5_000);
      child2.stdin.write("\r");
      await waitForOutput2(() => output2.includes("401 Unauthorized: deliberate recovery test"), "authorization error is surfaced to the TUI", 20_000);
      child2.stdin.write("Retry after authorization failure.");
      await waitForTrace2((trace) => trace.split("\n").some((line) => {
        try {
          const event = JSON.parse(line) as { event?: string; length?: number; focused?: boolean };
          return event.event === "composer-change" && event.length === 34 && event.focused === true;
        } catch { return false; }
      }), "composer remains usable after failed request", 5_000);
      const previousBackupAnswerCount = output2.split("backup-provider-roundtrip-ok").length - 1;
      child2.stdin.write("\r");
      await waitForOutput2(
        () => chatRequests.length === 4 && output2.split("backup-provider-roundtrip-ok").length - 1 > previousBackupAnswerCount,
        "next request succeeds after authorization failure",
        20_000,
      );
      assert.equal(chatRequests.length, 4, "initial, switched, rejected and recovered requests all reach the provider");
      assert.equal(chatRequests[2]?.provider, "backup-gateway");
      assert.equal(chatRequests[2]?.authorized, true, "rejected request still uses the reconnected credential");
      assert.match(chatRequests[2]?.messages ?? "", /This request should be rejected\./);
      assert.equal(chatRequests[3]?.provider, "backup-gateway");
      assert.equal(chatRequests[3]?.authorized, true, "recovery request uses the same valid credential");
      assert.match(chatRequests[3]?.messages ?? "", /Retry after authorization failure\./);

      const restartedConfig = JSON.parse(readFileSync(providerConfigPath, "utf8")) as { model?: string };
      assert.equal(restartedConfig.model, "backup-gateway/backup-chat-model", "the switched model must persist in global config");
    } finally {
      if (child2.exitCode === null && child2.signalCode === null) {
        child2.kill("SIGTERM");
        await Promise.race([new Promise<void>((resolve) => child2.once("exit", () => resolve())), delay(2_000)]);
      }
    }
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
