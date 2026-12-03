import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { realpathSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { AgentRuntime, type AgentEvent } from "../core/agent/runtime.js";
import { loadConfig, type LoadedConfig } from "../core/config/loader.js";
import type { Config } from "../core/config/schema.js";
import { SessionStore } from "../core/session/db.js";
import { sessionToJson, sessionToMarkdown } from "../core/session/export.js";
import { ProviderRegistry } from "../core/providers/registry.js";
import { VERSION } from "../brand.js";
import { CodeAgentError, errorMessage, isCodeAgentError } from "../util/errors.js";
import { createLogger } from "../util/log.js";
import { newId } from "../util/ids.js";
import { createOpenCodeEventHub } from "./opencode/event-api.js";
import { handleOpenCodeSessionApi } from "./opencode/session-api.js";
import { handleOpenCodeModelProviderApi } from "./opencode/model-provider-api.js";
import { handleOpenCodeAgentApi } from "./opencode/agent-api.js";
import { handleOpenCodeLocationCommandApi } from "./opencode/location-command-api.js";

const log = createLogger("server");
const BODY_LIMIT = 2 * 1024 * 1024;

export interface ServerOptions {
  directory: string;
  host?: string;
  port?: number;
  token?: string;
  autoApprove?: boolean;
  loaded?: LoadedConfig;
  config?: Config;
  store?: SessionStore;
}

export interface RunningServer {
  url: string;
  host: string;
  port: number;
  close: () => Promise<void>;
}

interface RunBody {
  prompt?: string;
  message?: string;
  sessionId?: string;
  agent?: string;
  model?: string;
  images?: string[];
  stream?: boolean;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

function tokenMatches(expected: string, received: string | undefined): boolean {
  if (!received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > BODY_LIMIT) throw new CodeAgentError("USAGE", "Request body is too large", { exitCode: 413 });
    chunks.push(buffer);
  }
  if (!size) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new CodeAgentError("USAGE", "Request body must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof CodeAgentError) throw error;
    throw new CodeAgentError("USAGE", "Request body is not valid JSON");
  }
}

function statusFor(error: unknown): number {
  if (!isCodeAgentError(error)) return 500;
  if (error.exitCode === 413) return 413;
  switch (error.code) {
    case "USAGE":
      return 400;
    case "SESSION":
      return 404;
    case "PERMISSION":
      return 403;
    case "ABORTED":
      return 499;
    default:
      return 500;
  }
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const directory = resolve(options.directory);
  let canonicalDirectory = directory;
  try {
    canonicalDirectory = realpathSync.native(directory);
  } catch {
    // The server will report a useful filesystem error when it accesses the project.
  }
  const isSessionInDirectory = (sessionDirectory: string): boolean => {
    try {
      return realpathSync.native(sessionDirectory) === canonicalDirectory;
    } catch {
      return resolve(sessionDirectory) === directory;
    }
  };
  const host = options.host ?? "127.0.0.1";
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!options.token && !isLoopback) {
    throw new CodeAgentError(
      "PERMISSION",
      "Refusing to expose the CodeAgent API on " + host + " without authentication.",
      { hint: "Set a strong --token or CODEAGENT_SERVER_TOKEN, or bind to 127.0.0.1." },
    );
  }
  const loaded = options.loaded ?? loadConfig({ directory });
  const config = options.config ?? loaded.config;
  const ownsStore = !options.store;
  const store = options.store ?? new SessionStore();
  const registry = new ProviderRegistry(config);
  const runtimes = new Map<string, Promise<AgentRuntime>>();
  const activeRuns = new Map<string, AbortController>();
  const eventHub = createOpenCodeEventHub(directory);

  const runtimeFor = (sessionDirectory: string): Promise<AgentRuntime> => {
    let runtime = runtimes.get(sessionDirectory);
    if (!runtime) {
      runtime = AgentRuntime.create({
        config,
        directory: sessionDirectory,
        store,
        autoApprove: options.autoApprove ?? false,
      });
      runtimes.set(sessionDirectory, runtime);
    }
    return runtime;
  };

  const writeSse = (res: ServerResponse, event: AgentEvent | { type: "done"; sessionId?: string; result?: unknown } | { type: "heartbeat" }): void => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (options.token) {
      const header = req.headers.authorization;
      const received = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
      if (!tokenMatches(options.token, received)) {
        sendJson(res, 401, { error: "Unauthorized", code: "AUTH" });
        return;
      }
    }

    if (req.method === "GET" && path === "/api/event") {
      const eventResponse = eventHub.subscribe(url);
      res.writeHead(eventResponse.status, {
        "content-type": eventResponse.headers.get("content-type") ?? "text/event-stream; charset=utf-8",
        "cache-control": eventResponse.headers.get("cache-control") ?? "no-cache, no-transform",
        connection: eventResponse.headers.get("connection") ?? "keep-alive",
        "x-accel-buffering": eventResponse.headers.get("x-accel-buffering") ?? "no",
      });
      const reader = eventResponse.body?.getReader();
      if (!reader) {
        res.end();
        return;
      }
      const cancel = () => { void reader.cancel().catch(() => undefined); };
      res.once("close", cancel);
      try {
        while (!res.destroyed) {
          const item = await reader.read();
          if (item.done) break;
          res.write(Buffer.from(item.value));
        }
      } finally {
        res.off("close", cancel);
        if (!res.destroyed) res.end();
        reader.releaseLock();
      }
      return;
    }

    const locationCommandResponse = handleOpenCodeLocationCommandApi({
      method: req.method ?? "GET",
      url,
      directory,
    });
    if (locationCommandResponse) {
      res.writeHead(locationCommandResponse.status, {
        "content-type": locationCommandResponse.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": locationCommandResponse.headers.get("cache-control") ?? "no-store",
      });
      res.end(Buffer.from(await locationCommandResponse.arrayBuffer()));
      return;
    }

    const agentResponse = handleOpenCodeAgentApi({
      method: req.method ?? "GET",
      url,
      directory,
      config,
      providers: registry,
    });
    if (agentResponse) {
      res.writeHead(agentResponse.status, {
        "content-type": agentResponse.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": agentResponse.headers.get("cache-control") ?? "no-store",
      });
      res.end(Buffer.from(await agentResponse.arrayBuffer()));
      return;
    }

    const modelProviderResponse = handleOpenCodeModelProviderApi({
      method: req.method ?? "GET",
      url,
      directory,
      providers: registry,
      config,
    });
    if (modelProviderResponse) {
      res.writeHead(modelProviderResponse.status, {
        "content-type": modelProviderResponse.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": modelProviderResponse.headers.get("cache-control") ?? "no-store",
      });
      res.end(Buffer.from(await modelProviderResponse.arrayBuffer()));
      return;
    }

    const promptSegments = path.split("/");
    const isPromptRequest = promptSegments.length === 5 && promptSegments[1] === "api" && promptSegments[2] === "session" && promptSegments[4] === "prompt";
    const isInterruptRequest = promptSegments.length === 5 && promptSegments[1] === "api" && promptSegments[2] === "session" && promptSegments[4] === "interrupt";
    if ((req.method === "POST" && isPromptRequest) || (req.method === "POST" && isInterruptRequest)) {
      const sessionId = decodeURIComponent(promptSegments[3] ?? "");
      const session = store.getSession(sessionId);
      if (!session || !isSessionInDirectory(session.directory)) {
        sendJson(res, 404, { name: "SessionNotFoundError", message: "Session not found" });
        return;
      }
      if (isInterruptRequest) {
        activeRuns.get(sessionId)?.abort();
        res.writeHead(204);
        res.end();
        return;
      }
      const body = await readBody(req);
      if (body.resume === false) {
        sendJson(res, 501, { name: "NotImplementedError", message: "Inbox-only delivery is not implemented yet" });
        return;
      }
      const prompt = typeof body.text === "string" ? body.text : "";
      if (!prompt.trim()) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "text is required" });
        return;
      }
      if (activeRuns.has(sessionId)) {
        sendJson(res, 409, { name: "ConflictError", message: "Session is already running; queue and steer delivery are not implemented yet" });
        return;
      }
      const id = typeof body.id === "string" ? body.id : newId("msg");
      const delivery = body.delivery === "queue" ? "queue" : "steer";
      const modelValue = body.model && typeof body.model === "object"
        ? body.model as { providerID?: unknown; id?: unknown }
        : undefined;
      const model = typeof modelValue?.providerID === "string" && typeof modelValue.id === "string"
        ? modelValue.providerID + "/" + modelValue.id
        : undefined;
      if (Array.isArray(body.files) && body.files.length) {
        sendJson(res, 501, { name: "NotImplementedError", message: "OpenCode file attachments are not implemented yet" });
        return;
      }
      if ((Array.isArray(body.agents) && body.agents.length) || (Array.isArray(body.skills) && body.skills.length)) {
        sendJson(res, 501, { name: "NotImplementedError", message: "Prompt agent and skill attachments are not implemented yet" });
        return;
      }
      if (body.delivery !== undefined && body.delivery !== "steer" && body.delivery !== "queue") {
        sendJson(res, 400, { name: "InvalidRequestError", message: "delivery must be steer or queue" });
        return;
      }
      const runtime = await runtimeFor(directory);
      const controller = new AbortController();
      activeRuns.set(sessionId, controller);
      const execution = runtime.run({
        prompt,
        sessionId,
        messageId: id,
        ...(typeof body.agent === "string" ? { agent: body.agent } : {}),
        ...(model ? { model } : {}),
        ...(Array.isArray(body.images) ? { images: body.images.filter((item): item is string => typeof item === "string") } : {}),
        signal: controller.signal,
        onEvent: (event) => eventHub.publish(event),
      });
      void execution.catch((error) => {
        log.warn("OpenCode protocol session prompt failed", { sessionId, error: errorMessage(error) });
      }).finally(() => {
        if (activeRuns.get(sessionId) === controller) activeRuns.delete(sessionId);
      });
      sendJson(res, 200, {
        data: {
          id,
          sessionID: sessionId,
          time: { created: Date.now() },
          type: "user",
          payload: { text: prompt },
          delivery,
        },
      });
      return;
    }

    const openCodeResponse = handleOpenCodeSessionApi({
      method: req.method ?? "GET",
      url,
      ...((req.method === "POST" || req.method === "PATCH") && (url.pathname === "/api/session" || url.pathname.startsWith("/api/session/")) ? { body: await readBody(req) } : {}),
      directory,
      serverUrl: url.origin,
      version: VERSION,
      store,
      providers: registry,
      config,
    });
    if (openCodeResponse) {
      res.writeHead(openCodeResponse.status, {
        "content-type": openCodeResponse.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": openCodeResponse.headers.get("cache-control") ?? "no-store",
      });
      if (openCodeResponse.status === 204) res.end();
      else res.end(Buffer.from(await openCodeResponse.arrayBuffer()));
      return;
    }

    if (req.method === "GET" && (path === "/health" || path === "/")) {
      sendJson(res, 200, { status: "ok", name: "codeagent", version: VERSION, directory });
      return;
    }

    if (req.method === "GET" && path === "/models") {
      const models = registry
        .configuredModels()
        .map((model) => ({ ref: model.ref, provider: model.provider, id: model.id, name: model.name, attachment: model.attachment }));
      sendJson(res, 200, { default: config.model ?? null, models });
      return;
    }

    if (req.method === "GET" && path === "/sessions") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 30) || 30, 1), 200);
      const sessions = store.listSessions({ directory, limit });
      sendJson(res, 200, { sessions });
      return;
    }

    const sessionMatch = /^\/sessions\/([^/]+)(\/export)?$/.exec(path);
    if (req.method === "GET" && sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1]!);
      const session = store.getSession(id);
      if (!session || !isSessionInDirectory(session.directory)) {
        sendJson(res, 404, { error: `No session ${id}`, code: "SESSION" });
        return;
      }
      const messages = store.listMessages(id);
      if (sessionMatch[2]) {
        const format = url.searchParams.get("format") ?? "markdown";
        if (format === "json") {
          sendJson(res, 200, JSON.parse(sessionToJson(session, messages)));
        } else {
          const markdown = sessionToMarkdown(session, messages);
          res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
          res.end(markdown);
        }
        return;
      }
      sendJson(res, 200, { session, messages });
      return;
    }

    if (req.method === "POST" && (path === "/run" || /^\/sessions\/[^/]+\/messages$/.test(path))) {
      const body = (await readBody(req)) as RunBody;
      const prompt = body.prompt ?? body.message ?? "";
      const sessionFromPath = /^\/sessions\/([^/]+)\/messages$/.exec(path)?.[1];
      const sessionId = body.sessionId ?? (sessionFromPath ? decodeURIComponent(sessionFromPath) : undefined);
      if (sessionId) {
        const existing = store.getSession(sessionId);
        if (!existing || !isSessionInDirectory(existing.directory)) {
          sendJson(res, 404, { error: `No session ${sessionId}`, code: "SESSION" });
          return;
        }
      }
      const images = Array.isArray(body.images) ? body.images.filter((value): value is string => typeof value === "string") : [];
      if (!prompt.trim() && !images.length) {
        sendJson(res, 400, { error: "prompt is required", code: "USAGE" });
        return;
      }
      const runtime = await runtimeFor(directory);
      const wantStream = body.stream !== false && (req.headers.accept?.includes("text/event-stream") ?? true);
      const controller = new AbortController();
      const abortOnDisconnect = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.once("close", abortOnDisconnect);

      if (!wantStream) {
        try {
          const result = await runtime.run({
            prompt,
            sessionId,
            agent: body.agent,
            model: body.model,
            images,
            signal: controller.signal,
          });
          if (!res.destroyed) sendJson(res, 200, result);
        } finally {
          res.off("close", abortOnDisconnect);
        }
        return;
      }

      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      });
      const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
      try {
        const result = await runtime.run({
          prompt,
          sessionId,
          agent: body.agent,
          model: body.model,
          images,
          signal: controller.signal,
          onEvent: (event) => {
            if (!res.destroyed && !controller.signal.aborted) writeSse(res, event);
          },
        });
        if (!res.destroyed && !controller.signal.aborted) {
          writeSse(res, { type: "done", sessionId: result.sessionId, result });
        }
      } catch (error) {
        if (!res.destroyed && !controller.signal.aborted) {
          writeSse(res, { type: "error", sessionId: sessionId ?? "", error: errorMessage(error) });
        }
      } finally {
        clearInterval(heartbeat);
        res.off("close", abortOnDisconnect);
        if (!res.destroyed) res.end();
      }
      return;
    }

    sendJson(res, 404, { error: `No route for ${req.method} ${path}`, code: "USAGE" });
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      log.warn("request failed", { url: req.url, error: String(error) });
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, statusFor(error), { error: errorMessage(error), code: isCodeAgentError(error) ? error.code : "INTERNAL" });
    });
  });

  const port = options.port ?? 4096;
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(port, host, () => {
      server.off("error", rejectPromise);
      resolvePromise();
    });
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const displayHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const urlHost = displayHost.includes(":") ? `[${displayHost}]` : displayHost;

  return {
    host,
    port: actualPort,
    url: `http://${urlHost}:${actualPort}`,
    async close() {
      for (const controller of activeRuns.values()) controller.abort();
      eventHub.close();
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
      await Promise.all([...runtimes.values()].map(async (runtime) => (await runtime).close({ store: false }).catch(() => undefined)));
      if (ownsStore) store.close();
    },
  };
}
