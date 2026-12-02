import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { buildLinuxSandboxCommand, buildSeatbeltSandboxCommand, isWithinSandboxRoot, sandboxCommand } from "../src/util/sandbox.js";
import { runCommand, which } from "../src/util/process.js";

function projectDirectory(): string {
  return mkdtempSync(join(tmpdir(), "codeagent-sandbox-test-"));
}

test("sandbox config is opt-in and network is a separate option", () => {
  assert.deepEqual(ConfigSchema.parse({}).sandbox, undefined);
  assert.deepEqual(
    ConfigSchema.parse({ sandbox: { enabled: true, network: false } }).sandbox,
    { enabled: true, network: false },
  );
});

test("Linux sandbox isolates network by default and only binds the project writable", (t) => {
  const directory = projectDirectory();
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const sandbox = buildLinuxSandboxCommand("/usr/bin/bwrap", "touch created.txt", directory);
  assert.equal(sandbox.inheritEnv, false);
  assert.match(sandbox.command, /--unshare-net/);
  assert.match(sandbox.command, /--ro-bind.*\/usr/);
  assert.match(sandbox.command, /--bind.*\/workspace/);
  assert.match(sandbox.command, /--chdir.*\/workspace/);
  assert.doesNotMatch(sandbox.command, /--bind[^\n]*\/home/);
  assert.equal(sandbox.env.HOME, "/tmp");
  assert.equal(sandbox.env.CODEAGENT_API_KEY, undefined);
});

test("Linux sandbox only enables networking when explicitly requested", (t) => {
  const directory = projectDirectory();
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const sandbox = buildLinuxSandboxCommand("/usr/bin/bwrap", "curl example.com", directory, true);
  assert.doesNotMatch(sandbox.command, /--unshare-net/);
});

test("macOS Seatbelt sandbox defaults to denied network access", (t) => {
  const directory = projectDirectory();
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const sandbox = buildSeatbeltSandboxCommand("/usr/bin/sandbox-exec", "echo safe", directory);
  assert.equal(sandbox.inheritEnv, false);
  assert.match(sandbox.command, /\(deny network\*\)/);
  assert.match(sandbox.command, /\(allow file-write\* \(subpath/);
  assert.equal(sandbox.env.HOME, "/private/tmp");
});

test("sandbox root checks reject siblings and parent traversal", () => {
  assert.equal(isWithinSandboxRoot("/workspace/project", "/workspace/project"), true);
  assert.equal(isWithinSandboxRoot("/workspace/project", "/workspace/project/src/main.ts"), true);
  assert.equal(isWithinSandboxRoot("/workspace/project", "/workspace/project-other/file.ts"), false);
  assert.equal(isWithinSandboxRoot("/workspace/project", "/workspace/secret.txt"), false);
});

test("runCommand can avoid inheriting parent secrets", async (t) => {
  const previous = process.env.CODEAGENT_SANDBOX_TEST_SECRET;
  process.env.CODEAGENT_SANDBOX_TEST_SECRET = "must-not-leak";
  t.after(() => {
    if (previous === undefined) delete process.env.CODEAGENT_SANDBOX_TEST_SECRET;
    else process.env.CODEAGENT_SANDBOX_TEST_SECRET = previous;
  });

  const result = await runCommand({
    command: 'printf "%s" "${CODEAGENT_SANDBOX_TEST_SECRET:-missing}"',
    inheritEnv: false,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
    timeoutMs: 5000,
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "missing");
});


test("Linux sandbox runtime permits project writes but denies host filesystem writes", async (t) => {
  if (process.platform !== "linux") {
    t.skip("Linux bubblewrap integration test");
    return;
  }
  const binary = await which("bwrap");
  assert.ok(binary, "CI must install bubblewrap before running sandbox integration tests");

  const directory = projectDirectory();
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const outsidePath = "/etc/codeagent-sandbox-test-" + process.pid;
  const command =
    "printf sandbox-ok > sandbox-result.txt && " +
    "if touch " + outsidePath + " 2>/dev/null; then exit 44; fi && " +
    "cat sandbox-result.txt";
  const execution = buildLinuxSandboxCommand(binary!, command, directory, false);
  const result = await runCommand({
    command: execution.command,
    cwd: execution.cwd,
    env: execution.env,
    inheritEnv: execution.inheritEnv,
    timeoutMs: 15_000,
  });

  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout.trim(), "sandbox-ok");
  assert.equal(readFileSync(join(directory, "sandbox-result.txt"), "utf8"), "sandbox-ok");
  assert.equal(existsSync(outsidePath), false, "the host /etc directory must remain unchanged");
});


test("macOS Seatbelt runtime permits project writes but denies host filesystem access", async (t) => {
  if (process.platform !== "darwin") {
    t.skip("macOS Seatbelt integration test");
    return;
  }
  const binary = await which("sandbox-exec");
  assert.ok(binary, "macOS runner must provide sandbox-exec");

  const directory = projectDirectory();
  const outsideDirectory = mkdtempSync(join(tmpdir(), "codeagent-sandbox-outside-"));
  const outsideFile = join(outsideDirectory, "private.txt");
  const systemProbe = "/private/etc/codeagent-sandbox-test-" + process.pid;
  writeFileSync(outsideFile, "must-remain-hidden");
  t.after(() => {
    rmSync(directory, { recursive: true, force: true });
    rmSync(outsideDirectory, { recursive: true, force: true });
    rmSync(systemProbe, { force: true });
  });

  const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
  const command =
    "printf sandbox-ok > sandbox-result.txt && " +
    "if cat " + quote(outsideFile) + " >/dev/null 2>&1; then exit 45; fi && " +
    "if touch " + quote(systemProbe) + " 2>/dev/null; then exit 46; fi && " +
    "cat sandbox-result.txt";
  const execution = await sandboxCommand(command, directory, false);
  const result = await runCommand({
    command: execution.command,
    cwd: execution.cwd,
    env: execution.env,
    inheritEnv: execution.inheritEnv,
    timeoutMs: 15_000,
  });

  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout.trim(), "sandbox-ok");
  assert.equal(readFileSync(join(directory, "sandbox-result.txt"), "utf8"), "sandbox-ok");
  assert.equal(existsSync(systemProbe), false, "the host /private/etc directory must remain unchanged");
});
