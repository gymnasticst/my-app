import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { readSSE } from "../../util/stream.js";
import { CodeAgentError } from "../../util/errors.js";
import { createLogger } from "../../util/log.js";
import { newId } from "../../util/ids.js";

const log = createLogger("mcp");
const PROTOCOL_VERSION = "2025-06-18";

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpCallResult {
  output: string;
  isError: boolean;
  raw?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number | string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpClient {
  readonly name: string;
  readonly kind: "local" | "remote";
  start(): Promise<void>;
  listTools(): Promise<McpToolInfo[]>;
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult>;
  close(): Promise<void>;
  serverInfo(): Record<string, unknown> | undefined;
}

function createRequester(name: string, timeoutMs: number) {
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  return {
    id(): number {
      return nextId++;
    },
    wait(id: number, extra?: AbortSignal): Promise<unknown> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new CodeAgentError("MCP", `${name}: MCP request ${id} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, reject, timer });
        extra?.addEventListener(
          "abort",
          () => {
            const entry = pending.get(id);
            if (!entry) return;
            clearTimeout(entry.timer);
            pending.delete(id);
            reject(new CodeAgentError("ABORTED", "MCP request aborted"));
          },
          { once: true },
        );
      });
    },
    settle(response: JsonRpcResponse): void {
      if (response.id === undefined) return;
      const id = typeof response.id === "string" ? Number(response.id) : response.id;
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(id);
      if (response.error) entry.reject(new CodeAgentError("MCP", `${name}: ${response.error.message}`, { details: response.error }));
      else entry.resolve(response.result);
    },
    rejectAll(error: Error): void {
      for (const [, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      pending.clear();
    },
    size(): number {
      return pending.size;
    },
  };
}

function contentToText(result: unknown): { output: string; isError: boolean } {
  const payload = result as {
    content?: { type?: string; text?: string; resource?: { text?: string; uri?: string } }[];
    isError?: boolean;
    toolResult?: unknown;
  };
  if (!payload || typeof payload !== "object") return { output: JSON.stringify(result), isError: false };
  const chunks: string[] = [];
  for (const item of payload.content ?? []) {
    if (item.type === "text" && item.text) chunks.push(item.text);
    else if (item.type === "resource" && item.resource) chunks.push(item.resource.text ?? item.resource.uri ?? "");
    else if (item.type === "image") chunks.push("[image content]");
    else chunks.push(JSON.stringify(item));
  }
  if (!chunks.length && payload.toolResult !== undefined) chunks.push(JSON.stringify(payload.toolResult));
  const output = chunks.join("\n").trim() || "(no output)";
  return { output, isError: Boolean(payload.isError) };
}

export class LocalMcpClient implements McpClient {
  readonly name: string;
  readonly kind = "local" as const;
  private readonly command: string[];
  private readonly environment: Record<string, string>;
  private readonly cwd: string;
  private readonly timeoutMs: number;
  private child?: ChildProcessWithoutNullStreams;
  private requester = createRequester("mcp", 30_000);
  private info?: Record<string, unknown>;
  private stderrTail: string[] = [];

  constructor(options: {
    name: string;
    command: string[];
    environment?: Record<string, string>;
    cwd: string;
    timeoutMs?: number;
  }) {
    this.name = options.name;
    this.command = options.command;
    this.environment = options.environment ?? {};
    this.cwd = options.cwd;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.requester = createRequester(options.name, this.timeoutMs);
  }

  private send(message: Record<string, unknown>): void {
    if (!this.child?.stdin.writable) throw new CodeAgentError("MCP", `${this.name}: MCP server is not running`);
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private request(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const id = this.requester.id();
    this.send({ jsonrpc: "2.0", id, method, params });
    return this.requester.wait(id, signal);
  }

  async start(): Promise<void> {
    const [command, ...args] = this.command;
    if (!command) throw new CodeAgentError("MCP", `${this.name}: empty command`);
    const child = spawn(command, args, {
      cwd: this.cwd,
      env: { ...process.env, ...this.environment },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let message: JsonRpcResponse;
      try {
        message = JSON.parse(trimmed) as JsonRpcResponse;
      } catch {
        log.debug("non-JSON stdout from MCP server", { server: this.name, line: trimmed.slice(0, 200) });
        return;
      }
      this.requester.settle(message);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      this.stderrTail.push(text);
      if (this.stderrTail.length > 40) this.stderrTail.shift();
      log.debug("mcp stderr", { server: this.name, text: text.slice(0, 500) });
    });
    child.on("exit", (code, signal) => {
      const tail = this.stderrTail.join("").trim().slice(-1000);
      this.requester.rejectAll(
        new CodeAgentError("MCP", `${this.name}: MCP server exited (${code ?? signal ?? "unknown"})${tail ? `: ${tail}` : ""}`),
      );
    });
    child.on("error", (error) => {
      this.requester.rejectAll(new CodeAgentError("MCP", `${this.name}: ${error.message}`, { cause: error }));
    });

    const init = (await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { roots: { listChanged: false } },
      clientInfo: { name: "codeagent", version: "0.1.0" },
    })) as Record<string, unknown>;
    this.info = (init?.serverInfo as Record<string, unknown>) ?? {};
    this.send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
    log.info("mcp server started", { server: this.name, serverInfo: this.info });
  }

  async listTools(): Promise<McpToolInfo[]> {
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = (await this.request("tools/list", cursor ? { cursor } : {})) as {
        tools?: { name?: string; description?: string; inputSchema?: Record<string, unknown> }[];
        nextCursor?: string;
      };
      for (const tool of result?.tools ?? []) {
        if (!tool.name) continue;
        tools.push({
          name: tool.name,
          description: tool.description ?? tool.name,
          inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
        });
      }
      cursor = result?.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult> {
    const result = await this.request("tools/call", { name, arguments: args }, signal);
    return contentToText(result);
  }

  async close(): Promise<void> {
    this.requester.rejectAll(new CodeAgentError("MCP", "MCP client closed"));
    if (!this.child) return;
    try {
      this.child.stdin.end();
      this.child.kill("SIGTERM");
    } catch {
      // already gone
    }
    this.child = undefined;
  }

  serverInfo(): Record<string, unknown> | undefined {
    return this.info;
  }
}

export class HttpMcpClient implements McpClient {
  readonly name: string;
  readonly kind = "remote" as const;
  private readonly url: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private requester = createRequester("mcp", 30_000);
  private sessionId?: string;
  private info?: Record<string, unknown>;

  constructor(options: { name: string; url: string; headers?: Record<string, string>; timeoutMs?: number }) {
    this.name = options.name;
    this.url = options.url;
    this.headers = options.headers ?? {};
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.requester = createRequester(options.name, this.timeoutMs);
  }

  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      ...this.headers,
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    const response = await fetch(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(this.timeoutMs),
    });
    const session = response.headers.get("mcp-session-id");
    if (session) this.sessionId = session;
    return response;
  }

  async start(): Promise<void> {
    const response = await this.post({
      jsonrpc: "2.0",
      id: this.requester.id(),
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "codeagent", version: "0.1.0" },
      },
    });
    if (!response.ok) throw new CodeAgentError("MCP", `${this.name}: HTTP ${response.status} during initialize`);
    const message = await this.readMessage(response);
    if (message?.error) throw new CodeAgentError("MCP", `${this.name}: ${message.error.message}`);
    this.info = ((message?.result as Record<string, unknown>)?.serverInfo as Record<string, unknown>) ?? {};
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }).catch(() => undefined);
    log.info("remote mcp connected", { server: this.name, url: this.url });
  }

  private async readMessage(response: Response): Promise<JsonRpcResponse | undefined> {
    const contentType = response.headers.get("content-type") ?? "";
    if (/text\/event-stream/i.test(contentType) && response.body) {
      for await (const data of readSSE(response.body)) {
        try {
          const parsed = JSON.parse(data) as JsonRpcResponse;
          if (parsed.id !== undefined || parsed.error) return parsed;
        } catch {
          continue;
        }
      }
      return undefined;
    }
    const text = await response.text();
    if (!text.trim()) return undefined;
    try {
      return JSON.parse(text) as JsonRpcResponse;
    } catch {
      return undefined;
    }
  }

  private async request(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const id = this.requester.id();
    const response = await this.post({ jsonrpc: "2.0", id, method, params }, signal);
    if (!response.ok) throw new CodeAgentError("MCP", `${this.name}: HTTP ${response.status} for ${method}`);
    const message = await this.readMessage(response);
    if (!message) throw new CodeAgentError("MCP", `${this.name}: empty response for ${method}`);
    if (message.error) throw new CodeAgentError("MCP", `${this.name}: ${message.error.message}`);
    return message.result;
  }

  async listTools(): Promise<McpToolInfo[]> {
    const result = (await this.request("tools/list", {})) as {
      tools?: { name?: string; description?: string; inputSchema?: Record<string, unknown> }[];
    };
    return (result?.tools ?? [])
      .filter((tool) => Boolean(tool.name))
      .map((tool) => ({
        name: tool.name!,
        description: tool.description ?? tool.name!,
        inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
      }));
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult> {
    return contentToText(await this.request("tools/call", { name, arguments: args }, signal));
  }

  async close(): Promise<void> {
    this.requester.rejectAll(new CodeAgentError("MCP", "MCP client closed"));
  }

  serverInfo(): Record<string, unknown> | undefined {
    return this.info;
  }
}

export function sanitizeToolName(server: string, tool: string): string {
  const clean = (value: string) => value.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^_+|_+$/g, "");
  return `${clean(server)}_${clean(tool)}`.slice(0, 64);
}

export function mcpRequestId(): number {
  return Number(newId("id").slice(-8).replace(/[^0-9]/g, "")) || Math.floor(Math.random() * 1_000_000);
}
