import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("TUI receives typing, bracketed paste and shortcuts through a real PTY", { timeout: 30_000 }, async (t) => {
  const probe = spawnSync("script", ["--version"], { encoding: "utf8" });
  if (probe.status !== 0 || !/util-linux/i.test((probe.stdout ?? "") + (probe.stderr ?? ""))) {
    t.skip("requires util-linux script(1) for a real pseudo-terminal");
    return;
  }

  const home = mkdtempSync(join(tmpdir(), "codeagent-tui-pty-home-"));
  const project = mkdtempSync(join(tmpdir(), "codeagent-tui-pty-project-"));
  const stdinLogPath = join(home, "stdin.log");
  const debugLogPath = join(home, "debug.log");
  const command = [
    "stty cols 120 rows 40",
    "exec " + [
      shellQuote(process.execPath),
      "--experimental-ffi",
      "--conditions=browser",
      "--import",
      shellQuote(fileURLToPath(import.meta.resolve("tsx"))),
      shellQuote(join(process.cwd(), "src/index.ts")),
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
      CODEAGENT_DEBUG_TUI: "1",
      CODEAGENT_DEBUG_TUI_LOG: debugLogPath,
      TSX_TSCONFIG_PATH: join(process.cwd(), "tsconfig.json"),
      OTUI_STDIN_LOG: stdinLogPath,
      OTUI_DEBUG: "1",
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
  const frameId = (trace: string) => Math.max(0, ...Array.from(trace.matchAll(/"frameId":(\d+)/g), (match) => Number(match[1])));
  const frameContains = (trace: string, expected: string) => trace.split("\n").some((line) => {
    if (!line.startsWith("frame ")) return false;
    try {
      return String((JSON.parse(line.slice(6)) as { renderedText?: string }).renderedText ?? "").includes(expected);
    } catch {
      return false;
    }
  });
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
    const stdinBytes = existsSync(stdinLogPath) ? readFileSync(stdinLogPath).toString("hex") : "(log not created)";
    const debugTrace = existsSync(debugLogPath) ? readFileSync(debugLogPath, "utf8") : "(debug log not created)";
    throw new Error("Timed out waiting for " + label + "\nstdin bytes (hex): " + stdinBytes + "\ndebug trace:\n" + debugTrace + "\nstdout:\n" + output.slice(-6000) + "\nstderr:\n" + errors);
  };

  try {
    await waitForOutput(() => output.includes("Ask CodeAgent to build"), "the Home composer", 12_000);

    let previousFrame = frameId(readTrace());
    child.stdin.write("typed input");
    let trace = await waitForTrace((value) => value.includes("textarea-content " + JSON.stringify({ text: "typed input", cursor: 11 })), "printable keyboard input", 5_000);
    trace = await waitForTrace((value) => frameId(value) > previousFrame && frameContains(value, "typed input"), "visible composer text after typing", 5_000);
    previousFrame = frameId(trace);

    child.stdin.write("\x1b[200~ pasted text\x1b[201~");
    trace = await waitForTrace((value) => value.includes("textarea-content " + JSON.stringify({ text: "typed input pasted text", cursor: 23 })), "bracketed paste", 5_000);
    trace = await waitForTrace((value) => frameId(value) > previousFrame && frameContains(value, "typed input pasted text"), "visible composer text after paste", 5_000);
    previousFrame = frameId(trace);

    child.stdin.write("\x10");
    await waitForTrace((value) => value.includes("palette-open"), "Ctrl+P command palette", 5_000);

    child.stdin.write("\x1b");
    await delay(500);
    child.stdin.write("!");
    await waitForTrace((value) => value.includes("textarea-content " + JSON.stringify({ text: "typed input pasted text!", cursor: 24 })), "composer input after closing the palette", 5_000);
    await waitForTrace((value) => frameContains(value, "typed input pasted text!"), "visible composer input after closing the palette", 5_000);

    child.stdin.write("\x03");
    await waitForOutput(() => child.exitCode !== null || child.signalCode !== null, "clean TUI exit", 5_000);
    assert.equal(child.exitCode, 0, "TUI should exit cleanly after Ctrl+C");
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await Promise.race([new Promise<void>((resolve) => child.once("exit", () => resolve())), delay(2_000)]);
    }
    rmSync(project, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
