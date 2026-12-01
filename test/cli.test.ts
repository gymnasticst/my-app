import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parseArgs, bool, flag } from "../src/cli/args.js";
import { parseJsonc, stripJsonc } from "../src/util/jsonc.js";
import { SessionStore } from "../src/core/session/db.js";
import { envKeyName, resolveApiKey } from "../src/core/auth/store.js";
import {
  finishChunk,
  mockConfig,
  openSse,
  sseDone,
  startMockProvider,
  tempProject,
  textChunk,
  toolCallChunks,
} from "./helpers.js";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const tsxCli = join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs");
const entry = join(repoRoot, "src", "index.ts");

function runCli(args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeout?: number }) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [tsxCli, entry, ...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`CLI timed out. stdout=${stdout} stderr=${stderr}`));
    }, options.timeout ?? 60_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

test("jsonc: strips comments and trailing commas, rejects garbage", () => {
  const source = `{
    // a line comment
    "name": "ca", /* block */
    "list": [1, 2, 3,],
  }`;
  assert.deepEqual(parseJsonc(source), { name: "ca", list: [1, 2, 3] });
  assert.throws(() => parseJsonc("{ nope: 1 }", "bad.json"), /Invalid JSON in bad\.json/);
  assert.match(stripJsonc('{"a": 1}'), /"a": 1/);
  assert.equal(parseJsonc('"https://example.com//x"'), "https://example.com//x");
});

test("args: parses positionals, value flags and booleans", () => {
  const args = parseArgs(["run", "--model", "mock/mock-1", "--yes", "--json", "fix", "the", "tests"]);
  assert.equal(args.command, "run");
  assert.equal(flag(args, "model"), "mock/mock-1");
  assert.equal(bool(args, "yes"), true);
  assert.equal(bool(args, "json"), true);
  assert.deepEqual(args.positionals, ["fix", "the", "tests"]);

  const inline = parseArgs(["config", "--theme=ca"]);
  assert.equal(flag(inline, "theme"), "ca");
  assert.throws(() => parseArgs(["run", "--model"]), /Missing value/);
});

test("cli: ca run executes a tool and prints a JSON result", async (t) => {
  const project = tempProject({ "package.json": '{"name":"fixture"}\n' });
  t.after(() => project.cleanup());

  const provider = await startMockProvider((request, res) => {
    openSse(res);
    const messages = Array.isArray(request.body?.messages) ? request.body.messages : [];
    if (!messages.some((message: any) => message.role === "tool")) {
      const args = JSON.stringify({ filePath: "notes.txt", content: "written by ca run\n" });
      for (const frame of toolCallChunks("call_cli_1", "write", args, 2)) res.write(frame);
      res.write(finishChunk("tool_calls"));
      res.write(sseDone());
      res.end();
      return;
    }
    res.write(textChunk("Created notes.txt in the project."));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());

  writeFileSync(join(project.directory, "ca.json"), JSON.stringify(mockConfig(provider.baseURL), null, 2));

  const result = await runCli(["run", "--yes", "--json", "write notes.txt"], {
    cwd: project.directory,
    env: { CODEAGENT_HOME: project.home, NO_COLOR: "1" },
  });

  assert.equal(result.code, 0, `stderr: ${result.stderr}`);
  const lines = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
  const final = lines.find((line) => line.type === "result");
  assert.ok(final, "JSON result line printed");
  assert.equal(final.error, null);
  assert.match(final.text, /Created notes\.txt/);
  assert.deepEqual(
    lines.filter((line) => line.type === "tool").map((line) => `${line.name}:${line.status}`),
    ["write:started", "write:completed"],
  );

  assert.ok(existsSync(join(project.directory, "notes.txt")));
  assert.equal(readFileSync(join(project.directory, "notes.txt"), "utf8"), "written by ca run\n");

  const store = new SessionStore(join(project.home, "data", "ca.db"));
  t.after(() => store.close());
  const session = store.getSession(final.sessionId);
  assert.ok(session, "session persisted under CODEAGENT_HOME");
  assert.equal(session?.directory, project.directory);
});

test("cli: --help lists the command surface", async () => {
  const result = await runCli(["--help"], { cwd: repoRoot, env: { CODEAGENT_HOME: "/tmp/ca-help-test" } });
  assert.equal(result.code, 0);
  const output = result.stdout + result.stderr;
  for (const command of ["run", "tui", "auth", "models", "sessions", "mcp", "agents", "config", "doctor"]) {
    assert.ok(output.includes(command), `--help mentions ${command}`);
  }
});


test("auth: CODEAGENT_API_KEY is canonical and FERRO_API_KEY remains a fallback", () => {
  const names = ["CODEAGENT_API_KEY_EXAMPLE", "FERRO_API_KEY_EXAMPLE", "EXAMPLE_API_KEY"];
  const previous = names.map((name) => [name, process.env[name]] as const);
  try {
    for (const name of names) delete process.env[name];
    process.env.CODEAGENT_API_KEY_EXAMPLE = "codeagent-key";
    process.env.FERRO_API_KEY_EXAMPLE = "legacy-key";
    process.env.EXAMPLE_API_KEY = "provider-key";
    assert.equal(envKeyName("example"), "CODEAGENT_API_KEY_EXAMPLE");
    assert.equal(resolveApiKey({ provider: "example", builtinEnv: ["EXAMPLE_API_KEY"] }), "codeagent-key");

    delete process.env.CODEAGENT_API_KEY_EXAMPLE;
    assert.equal(resolveApiKey({ provider: "example", builtinEnv: ["EXAMPLE_API_KEY"] }), "legacy-key");

    delete process.env.FERRO_API_KEY_EXAMPLE;
    assert.equal(resolveApiKey({ provider: "example", builtinEnv: ["EXAMPLE_API_KEY"] }), "provider-key");
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("cli: sessions show accepts the 10-character suffix shown by sessions list", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const store = new SessionStore(join(project.home, "data", "ca.db"));
  const session = store.createSession({ directory: project.directory, title: "Short session ID works" });
  store.close();

  const result = await runCli(["sessions", "show", session.id.slice(-10)], {
    cwd: project.directory,
    env: { CODEAGENT_HOME: project.home, NO_COLOR: "1" },
  });
  assert.equal(result.code, 0, `stderr: ${result.stderr}`);
  assert.match(result.stdout, /Short session ID works/);
});
