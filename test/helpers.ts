import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

export interface MockRequest {
  path: string;
  body: any;
  headers: IncomingMessage["headers"];
}

export type MockHandler = (request: MockRequest, res: ServerResponse) => void;

export interface MockProvider {
  baseURL: string;
  requests: MockRequest[];
  close(): Promise<void>;
}

export async function startMockProvider(handler: MockHandler): Promise<MockProvider> {
  const requests: MockRequest[] = [];
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      let body: unknown = undefined;
      try {
        body = raw ? JSON.parse(raw) : undefined;
      } catch {
        body = raw;
      }
      const request: MockRequest = { path: req.url ?? "", body, headers: req.headers };
      requests.push(request);
      handler(request, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    baseURL: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export function sseFrame(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export function sseDone(): string {
  return "data: [DONE]\n\n";
}

export function openSse(res: ServerResponse): void {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
}

export function textChunk(text: string): string {
  return sseFrame({ choices: [{ index: 0, delta: { content: text } }] });
}

export function finishChunk(reason = "stop"): string {
  return sseFrame({ choices: [{ index: 0, delta: {}, finish_reason: reason }] });
}

export function toolCallChunks(id: string, name: string, args: string, splits = 2): string[] {
  const size = Math.max(1, Math.ceil(args.length / splits));
  const chunks: string[] = [];
  for (let index = 0; index * size < args.length; index++) {
    const part = args.slice(index * size, (index + 1) * size);
    chunks.push(
      sseFrame({
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  ...(index === 0 ? { id, type: "function" } : {}),
                  function: { ...(index === 0 ? { name } : {}), arguments: part },
                },
              ],
            },
          },
        ],
      }),
    );
  }
  return chunks;
}

export interface TempProject {
  directory: string;
  home: string;
  write(name: string, content: string): string;
  cleanup(): void;
}

export function tempProject(files: Record<string, string> = {}): TempProject {
  const root = mkdtempSync(join(tmpdir(), "codeagent-test-"));
  const directory = join(root, "project");
  const home = join(root, "home");
  mkdirSync(directory, { recursive: true });
  mkdirSync(home, { recursive: true });
  const project: TempProject = {
    directory,
    home,
    write(name: string, content: string): string {
      const path = join(directory, name);
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, content, "utf8");
      return path;
    },
    cleanup(): void {
      rmSync(root, { recursive: true, force: true });
    },
  };
  for (const [name, content] of Object.entries(files)) project.write(name, content);
  return project;
}

export function mockConfig(baseURL: string, model = "mock-1") {
  return {
    model: `mock/${model}`,
    provider: {
      mock: {
        name: "Mock",
        api: "openai" as const,
        options: { baseURL: `${baseURL}/v1`, apiKey: "test-key", maxRetries: 0 },
        models: {
          [model]: { name: "Mock model", limit: { context: 8192, output: 2048 } },
        },
      },
    },
  };
}
