import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { extname, resolve } from "node:path";
import type { LspServerConfig } from "../config/schema.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("lsp");

export interface DiagnosticPosition {
  line: number;
  character: number;
}

export interface Diagnostic {
  uri: string;
  severity?: number;
  message: string;
  source?: string;
  code?: string | number;
  range?: { start: DiagnosticPosition; end: DiagnosticPosition };
}

interface RpcMessage {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

const SEVERITY: Record<number, string> = { 1: "error", 2: "warning", 3: "info", 4: "hint" };

const LANGUAGE_IDS: Record<string, string> = {
  ".ts": "typescript",
  ".tsx": "typescriptreact",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "javascript",
  ".jsx": "javascriptreact",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".pyi": "python",
  ".rs": "rust",
  ".go": "go",
  ".c": "c",
  ".h": "c",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".hpp": "cpp",
  ".java": "java",
  ".rb": "ruby",
  ".php": "php",
  ".lua": "lua",
  ".sh": "shellscript",
  ".css": "css",
  ".scss": "scss",
  ".html": "html",
  ".json": "json",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
  ".md": "markdown",
};

export function languageIdFor(filePath: string): string {
  return LANGUAGE_IDS[extname(filePath).toLowerCase()] ?? "plaintext";
}

export function defaultExtensionsFor(serverId: string): string[] {
  const lower = serverId.toLowerCase();
  if (/(typescript|tsserver|ts-ls|deno)/.test(lower)) return [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
  if (/python|pyright|pylsp|ruff/.test(lower)) return [".py", ".pyi"];
  if (/rust|rust-analyzer/.test(lower)) return [".rs"];
  if (/go|gopls/.test(lower)) return [".go"];
  if (/clang|cpp|c\+\+/.test(lower)) return [".c", ".h", ".cc", ".cpp", ".hpp"];
  if (/java|jdt/.test(lower)) return [".java"];
  return [".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs"];
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

class RpcConnection {
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(message: RpcMessage) => void>();
  closed = false;

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (text) log.debug("lsp stderr", { text: text.slice(0, 400) });
    });
    child.on("exit", (code) => this.fail(new Error(`Language server exited with code ${code ?? "null"}`)));
    child.on("error", (error) => this.fail(error));
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      const header = this.buffer.subarray(0, headerEnd).toString("ascii");
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) return;
      const body = this.buffer.subarray(start, start + length).toString("utf8");
      this.buffer = this.buffer.subarray(start + length);
      try {
        const message = JSON.parse(body) as RpcMessage;
        this.dispatch(message);
      } catch (error) {
        log.warn("invalid lsp message", { error: String(error) });
      }
    }
  }

  private dispatch(message: RpcMessage): void {
    if (message.id !== undefined && message.method === undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
      return;
    }
    if (message.id !== undefined && message.method) {
      // Server-to-client request (workspace/configuration, window/workDoneProgress/create).
      this.send({ jsonrpc: "2.0", id: message.id, result: message.method === "workspace/configuration" ? [] : null });
      return;
    }
    for (const listener of this.listeners) listener(message);
  }

  onMessage(listener: (message: RpcMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(payload: Record<string, unknown>): void {
    if (this.closed) return;
    const body = JSON.stringify({ jsonrpc: "2.0", ...payload });
    const header = `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n`;
    this.child.stdin.write(header + body);
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`Language server timed out on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer });
      this.send({ id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.send({ method, params });
  }

  private fail(error: Error): void {
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  async close(): Promise<void> {
    this.closed = true;
    try {
      this.child.stdin.end();
    } catch {
      // Ignore: the server may already be gone.
    }
    this.child.kill("SIGTERM");
    await new Promise<void>((resolvePromise) => {
      if (this.child.exitCode !== null) return resolvePromise();
      const timer = setTimeout(() => {
        this.child.kill("SIGKILL");
        resolvePromise();
      }, 1500);
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolvePromise();
      });
    });
  }
}

export interface LspServerSpec {
  id: string;
  command: string[];
  extensions: string[];
  root?: string;
  initOptions?: Record<string, unknown>;
}

export class LspClient {
  readonly spec: LspServerSpec;
  private readonly root: string;
  private readonly connection: RpcConnection;
  private readonly versions = new Map<string, number>();
  private readonly diagnostics = new Map<string, Diagnostic[]>();
  private readonly publishedAt = new Map<string, number>();
  private readonly changedAt = new Map<string, number>();
  private readonly waiters = new Map<string, { resolve: () => void; timer: NodeJS.Timeout }>();
  private ready = false;
  private disposed = false;

  private constructor(spec: LspServerSpec, root: string, child: ChildProcessWithoutNullStreams) {
    this.spec = spec;
    this.root = resolve(root);
    this.connection = new RpcConnection(child);
    this.connection.onMessage((message) => {
      if (message.method === "textDocument/publishDiagnostics") {
        const params = message.params as { uri?: string; diagnostics?: Diagnostic[] } | undefined;
        if (!params?.uri) return;
        this.diagnostics.set(params.uri, params.diagnostics ?? []);
        this.publishedAt.set(params.uri, Date.now());
        this.waiters.get(params.uri)?.resolve();
      }
    });
  }

  static async start(spec: LspServerSpec, root: string, timeoutMs = 10_000): Promise<LspClient> {
    const [command, ...args] = spec.command;
    if (!command) throw new Error(`LSP server "${spec.id}" has an empty command.`);
    const child = spawn(command, args, {
      cwd: resolve(root),
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });
    const client = new LspClient(spec, root, child);
    try {
      await client.initialize(timeoutMs);
      return client;
    } catch (error) {
      await client.close().catch(() => undefined);
      throw error;
    }
  }

  private async initialize(timeoutMs: number): Promise<void> {
    const rootUri = pathToFileURL(this.root).href;
    await this.connection.request(
      "initialize",
      {
        processId: process.pid,
        rootUri,
        rootPath: this.root,
        workspaceFolders: [{ uri: rootUri, name: this.root.split("/").pop() ?? "root" }],
        capabilities: {
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: false },
            publishDiagnostics: { relatedInformation: true },
            hover: { contentFormat: ["plaintext", "markdown"] },
          },
          workspace: { workspaceFolders: true, configuration: true },
          window: { workDoneProgress: true },
        },
        initializationOptions: this.spec.initOptions ?? {},
      },
      timeoutMs,
    );
    this.connection.notify("initialized", {});
    this.ready = true;
  }

  async open(filePath: string): Promise<void> {
    if (!this.ready) throw new Error(`Language server "${this.spec.id}" is not ready`);
    const absolute = resolve(filePath);
    const uri = pathToFileURL(absolute).href;
    const text = readFileSync(absolute, "utf8");
    const version = (this.versions.get(uri) ?? 0) + 1;
    this.versions.set(uri, version);
    this.changedAt.set(uri, Date.now());
    const languageId = languageIdFor(absolute);
    if (version === 1) {
      this.connection.notify("textDocument/didOpen", { textDocument: { uri, languageId, version, text } });
    } else {
      this.connection.notify("textDocument/didChange", {
        textDocument: { uri, version },
        contentChanges: [{ text }],
      });
    }
  }

  async waitForDiagnostics(filePath: string, timeoutMs = 5000): Promise<Diagnostic[]> {
    const uri = pathToFileURL(resolve(filePath)).href;
    const changed = this.changedAt.get(uri) ?? 0;
    const published = this.publishedAt.get(uri) ?? 0;
    if (published < changed) await this.settle(uri, timeoutMs);
    return this.diagnostics.get(uri) ?? [];
  }

  private settle(uri: string, timeoutMs: number): Promise<void> {
    return new Promise((resolvePromise) => {
      const prior = this.waiters.get(uri);
      if (prior) clearTimeout(prior.timer);
      const timer = setTimeout(() => {
        this.waiters.delete(uri);
        resolvePromise();
      }, timeoutMs);
      this.waiters.set(uri, {
        resolve: () => {
          clearTimeout(timer);
          this.waiters.delete(uri);
          resolvePromise();
        },
        timer,
      });
    });
  }

  async close(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    try {
      await this.connection.request("shutdown", null, 1000);
      this.connection.notify("exit", null);
    } catch {
      // The server may already be gone; the connection close below is enough.
    }
    await this.connection.close();
  }
}

export function formatDiagnostic(relativePath: string, diagnostic: Diagnostic): string {
  const severity = SEVERITY[diagnostic.severity ?? 1] ?? "error";
  const start = diagnostic.range?.start;
  const position = start ? `${start.line + 1}:${start.character + 1}: ` : "";
  const code = diagnostic.code !== undefined ? ` [${diagnostic.code}]` : "";
  const source = diagnostic.source ? ` (${diagnostic.source})` : "";
  return `${relativePath}:${position}${severity}: ${diagnostic.message}${code}${source}`;
}
