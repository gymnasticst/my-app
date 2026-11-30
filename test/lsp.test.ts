import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { AgentRuntime } from "../src/core/agent/runtime.js";
import { LspManager } from "../src/core/lsp/manager.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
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

const FAKE_LSP = String.raw`
let buffer = Buffer.alloc(0);
function send(message) {
  const body = JSON.stringify(message);
  process.stdout.write("Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body);
}
function publish(uri, text) {
  const diagnostics = String(text).includes("BROKEN")
    ? [{ range: { start: { line: 0, character: 14 }, end: { line: 0, character: 20 } }, severity: 1, message: "Cannot find name 'BROKEN'.", source: "fake-lsp", code: 2304 }]
    : [];
  send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics } });
}
function parse() {
  for (;;) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd < 0) return;
    const match = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, headerEnd).toString());
    if (!match) { buffer = buffer.subarray(headerEnd + 4); continue; }
    const length = Number(match[1]);
    if (buffer.length < headerEnd + 4 + length) return;
    const message = JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString());
    buffer = buffer.subarray(headerEnd + 4 + length);
    if (message.method === "initialize") {
      send({ jsonrpc: "2.0", id: message.id, result: { capabilities: { textDocumentSync: 1 } } });
    } else if (message.method === "shutdown") {
      send({ jsonrpc: "2.0", id: message.id, result: null });
    } else if (message.method === "exit") {
      process.exit(0);
    } else if (message.method === "textDocument/didOpen" || message.method === "textDocument/didChange") {
      const document = message.params.textDocument;
      const text = document.text ?? message.params.contentChanges?.[0]?.text ?? "";
      publish(document.uri, text);
    }
  }
}
process.stdin.on("data", (chunk) => { buffer = Buffer.concat([buffer, chunk]); parse(); });
process.stdin.on("end", () => process.exit(0));
`;

test("lsp: collects publishDiagnostics from a language server", async (t) => {
  const project = tempProject({
    "fake-lsp.mjs": FAKE_LSP,
    "broken.ts": "const value = BROKEN;\n",
    "clean.ts": "export const value = 1;\n",
  });
  t.after(() => project.cleanup());
  const config = ConfigSchema.parse({
    ...mockConfig("http://127.0.0.1:1"),
    lsp: { fake: { command: [process.execPath, join(project.directory, "fake-lsp.mjs")], extensions: [".ts"] } },
  });
  const manager = new LspManager(config, project.directory);
  t.after(() => manager.close());
  assert.equal(manager.enabled, true);
  assert.equal(manager.handles("broken.ts"), true);
  assert.equal(manager.handles("notes.md"), false);

  const broken = await manager.diagnosticsFor("broken.ts");
  assert.ok(broken);
  assert.equal(broken.server, "fake");
  assert.equal(broken.diagnostics.length, 1);
  assert.match(manager.formatReport(broken), /broken\.ts:1:15: error: Cannot find name 'BROKEN'\./);

  const text = await manager.checkFiles(["broken.ts"]);
  assert.ok(text);
  assert.match(text, /LSP: 1 error after this change/);
  assert.match(text, /fake-lsp/);

  const clean = await manager.diagnosticsFor("clean.ts");
  assert.ok(clean);
  assert.equal(clean.diagnostics.length, 0);
  assert.equal(await manager.checkFiles(["clean.ts"]), undefined);
});

test("lsp: diagnostics are appended to the tool result the model sees", async (t) => {
  const project = tempProject({ "fake-lsp.mjs": FAKE_LSP });
  t.after(() => project.cleanup());
  type Captured = { messages: Array<{ role: string; content: unknown }> };
  const seen: Captured[] = [];
  const provider = await startMockProvider((request, res) => {
    openSse(res);
    const messages = Array.isArray(request.body?.messages) ? request.body.messages : [];
    seen.push({ messages });
    const sawTool = messages.some((message: any) => message.role === "tool");
    if (!sawTool) {
      const args = JSON.stringify({ filePath: "bad.ts", content: "const value = BROKEN;\n" });
      for (const frame of toolCallChunks("call_write_lsp", "write", args, 2)) res.write(frame);
      for (const frame of [finishChunk("tool_calls"), sseDone()]) res.write(frame);
      res.end();
      return;
    }
    res.write(textChunk("Reported the diagnostic."));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());

  const store = new SessionStore(":memory:");
  const snapshots = new SnapshotStore(store, join(project.home, "snapshots"));
  const config = ConfigSchema.parse({
    ...mockConfig(provider.baseURL),
    lsp: { fake: { command: [process.execPath, join(project.directory, "fake-lsp.mjs")], extensions: [".ts"] } },
  });
  const runtime = await AgentRuntime.create({
    config,
    directory: project.directory,
    store,
    snapshots,
    autoApprove: true,
  });
  t.after(() => runtime.close());

  const result = await runtime.run({ prompt: "write bad.ts" });
  assert.equal(result.error, undefined);
  assert.match(result.text, /Reported the diagnostic/);

  const second = seen[1];
  assert.ok(second);
  const toolMessage = second.messages.find((message) => message.role === "tool");
  assert.ok(toolMessage);
  const output = String(toolMessage.content);
  assert.match(output, /Wrote \d+ bytes/);
  assert.match(output, /LSP: 1 error after this change/);
  assert.match(output, /bad\.ts:1:15: error: Cannot find name 'BROKEN'/);
});
