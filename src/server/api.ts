import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { realpathSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { AgentRuntime, type AgentEvent, type PromptAgentAttachment, type PromptFileAttachment, type PromptSkillAttachment } from "../core/agent/runtime.js";
import type { SessionInboxItem } from "../core/session/model.js";
import { loadConfig, type LoadedConfig } from "../core/config/loader.js";
import type { Config } from "../core/config/schema.js";
import { SessionStore } from "../core/session/db.js";
import { SnapshotStore } from "../core/session/snapshots.js";
import { sessionToJson, sessionToMarkdown } from "../core/session/export.js";
import { createProviderCoreRuntime } from "../core/providers/provider-core-runtime.js";
import { VERSION } from "../brand.js";
import { CodeAgentError, errorMessage, isCodeAgentError } from "../util/errors.js";
import { createLogger } from "../util/log.js";
import { newId } from "../util/ids.js";
import { findCommand, loadCommands, renderCommand } from "../core/commands/loader.js";
import { PermissionEngine, type PermissionAction } from "../core/permission/engine.js";
import { loadAgents } from "../core/agent/agents.js";
import { createOpenCodeEventHub } from "./opencode/event-api.js";
import { handleOpenCodeSessionApi } from "./opencode/session-api.js";
import { handleOpenCodeModelProviderApi } from "./opencode/model-provider-api.js";
import { handleOpenCodeAgentApi } from "./opencode/agent-api.js";
import { handleOpenCodeLocationCommandApi } from "./opencode/location-command-api.js";
import { PermissionBroker } from "./opencode/permission-api.js";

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

async function readBody(req: IncomingMessage, limit = BODY_LIMIT): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limit) throw new CodeAgentError("USAGE", "Request body is too large", { exitCode: 413 });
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
  const providerCore = createProviderCoreRuntime({ config, directory });
  const snapshots = new SnapshotStore(store);
  const runtimes = new Map<string, Promise<AgentRuntime>>();
  const activeRuns = new Map<string, AbortController>();
  const activeRunPromises = new Map<string, Promise<void>>();
  const resumeAfterInterrupt = new Set<string>();
  let shuttingDown = false;
  const eventHub = createOpenCodeEventHub(directory);
  const permissionBroker = new PermissionBroker((type, data) => eventHub.publishProtocol(type, data));

  const runtimeFor = (sessionDirectory: string): Promise<AgentRuntime> => {
    let runtime = runtimes.get(sessionDirectory);
    if (!runtime) {
      runtime = AgentRuntime.create({
        config,
        directory: sessionDirectory,
        store,
        snapshots,
        providerCore,
        ask: (request) => permissionBroker.ask(request),
        autoApprove: options.autoApprove ?? false,
      });
      runtimes.set(sessionDirectory, runtime);
    }
    return runtime;
  };

  const startSessionInbox = (sessionId: string, controller: AbortController): Promise<void> => {
    let task: Promise<void>;
    task = (async () => {
      const runtime = await runtimeFor(directory);
      let item = store.takeNextInbox(sessionId);
      while (item && !controller.signal.aborted) {
        const payload = item.payload;
        const prompt = typeof payload.text === "string" ? payload.text : "";
        const images = Array.isArray(payload.images)
          ? payload.images.filter((value): value is string => typeof value === "string")
          : [];
        try {
          await runtime.run({
            prompt,
            sessionId,
            messageId: item.id,
            ...(typeof payload.agent === "string" ? { agent: payload.agent } : {}),
            ...(typeof payload.model === "string" ? { model: payload.model } : {}),
            ...(images.length ? { images } : {}),
            ...(Array.isArray(payload.files) ? { files: payload.files as PromptFileAttachment[] } : {}),
            ...(Array.isArray(payload.agents) ? { agents: payload.agents as PromptAgentAttachment[] } : {}),
            ...(Array.isArray(payload.skills) ? { skills: payload.skills as PromptSkillAttachment[] } : {}),
            ...((payload.metadata && typeof payload.metadata === "object" && !Array.isArray(payload.metadata)) || payload.synthetic === true
              ? {
                  metadata: {
                    ...(payload.metadata && typeof payload.metadata === "object" && !Array.isArray(payload.metadata)
                      ? payload.metadata as Record<string, unknown>
                      : {}),
                    ...(payload.synthetic === true ? { synthetic: true, ...(typeof payload.description === "string" ? { description: payload.description } : {}) } : {}),
                  },
                }
              : {}),
            signal: controller.signal,
            onEvent: (event) => eventHub.publish(event),
            onBeforeModelCall: async () => store.takeInbox(sessionId, "steer"),
          });
        } catch (error) {
          if (!controller.signal.aborted) {
            log.warn("OpenCode protocol session prompt failed", { sessionId, error: errorMessage(error) });
          }
          break;
        }
        item = store.takeNextInbox(sessionId);
      }
    })().catch((error) => {
      if (!controller.signal.aborted) {
        log.warn("OpenCode session inbox worker failed", { sessionId, error: errorMessage(error) });
      }
    }).finally(() => {
      if (activeRuns.get(sessionId) === controller) activeRuns.delete(sessionId);
      if (activeRunPromises.get(sessionId) === task) activeRunPromises.delete(sessionId);
      const resume = resumeAfterInterrupt.delete(sessionId);
      if (!shuttingDown && resume && !activeRuns.has(sessionId) && store.listInbox(sessionId).length > 0) {
        const nextController = new AbortController();
        activeRuns.set(sessionId, nextController);
        void startSessionInbox(sessionId, nextController);
      }
    });
    activeRunPromises.set(sessionId, task);
    return task;
  };

  const protocolInboxItem = (item: SessionInboxItem) => ({
    id: item.id,
    sessionID: item.sessionId,
    time: { created: item.createdAt },
    type: item.payload.synthetic === true ? "synthetic" : "user",
    payload: item.payload.synthetic === true
      ? {
          text: item.payload.text,
          ...(typeof item.payload.description === "string" ? { description: item.payload.description } : {}),
          ...(item.payload.metadata && typeof item.payload.metadata === "object" ? { metadata: item.payload.metadata } : {}),
        }
      : item.payload,
    delivery: item.delivery,
  });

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
    });
    if (agentResponse) {
      res.writeHead(agentResponse.status, {
        "content-type": agentResponse.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": agentResponse.headers.get("cache-control") ?? "no-store",
      });
      res.end(Buffer.from(await agentResponse.arrayBuffer()));
      return;
    }

    const modelProviderResponse = await handleOpenCodeModelProviderApi({
      method: req.method ?? "GET",
      url,
      directory,
      providerCore,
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
    const isSessionRoute = path !== "/api/session/active" && promptSegments.length >= 4 && promptSegments[1] === "api" && promptSegments[2] === "session";
    const sessionId = isSessionRoute ? decodeURIComponent(promptSegments[3] ?? "") : "";
    const session = isSessionRoute ? store.getSession(sessionId) : undefined;
    if (isSessionRoute && (!session || !isSessionInDirectory(session.directory))) {
      sendJson(res, 404, { name: "SessionNotFoundError", message: "Session not found" });
      return;
    }

    const isPromptRequest = isSessionRoute && promptSegments.length === 5 && promptSegments[4] === "prompt";
    const isInterruptRequest = isSessionRoute && promptSegments.length === 5 && promptSegments[4] === "interrupt";
    const isCommandRequest = isSessionRoute && promptSegments.length === 5 && promptSegments[4] === "command";
    const isSyntheticRequest = isSessionRoute && promptSegments.length === 5 && promptSegments[4] === "synthetic";
    const isPermissionListRequest = isSessionRoute && promptSegments.length === 5 && promptSegments[4] === "permission";
    const isPermissionItemRequest = isSessionRoute && promptSegments.length === 6 && promptSegments[4] === "permission";
    const isPermissionReplyRequest = isSessionRoute && promptSegments.length === 7 && promptSegments[4] === "permission" && promptSegments[6] === "reply";
    const isInboxListRequest = isSessionRoute && promptSegments.length === 5 && promptSegments[4] === "inbox";
    const inboxItemMatch = /^\/api\/session\/([^/]+)\/inbox\/([^/]+)$/.exec(path);
    const isInboxItemRequest = Boolean(inboxItemMatch);
    const isWaitRequest = promptSegments.length === 6 && promptSegments[1] === "api" && promptSegments[2] === "experimental" && promptSegments[3] === "session" && promptSegments[5] === "wait";

    if (req.method === "GET" && isInboxListRequest) {
      sendJson(res, 200, { data: store.listInbox(sessionId).map(protocolInboxItem) });
      return;
    }

    if (isInboxItemRequest && req.method === "DELETE") {
      store.cancelInbox(decodeURIComponent(inboxItemMatch?.[1] ?? sessionId), decodeURIComponent(inboxItemMatch?.[2] ?? ""));
      res.writeHead(204);
      res.end();
      return;
    }

    if (isInboxItemRequest && req.method === "PATCH") {
      const body = await readBody(req);
      if (body.delivery !== "steer" && body.delivery !== "queue") {
        sendJson(res, 400, { name: "InvalidRequestError", message: "delivery must be steer or queue" });
        return;
      }
      const changed = store.updateInboxDelivery(decodeURIComponent(inboxItemMatch?.[1] ?? sessionId), decodeURIComponent(inboxItemMatch?.[2] ?? ""), body.delivery);
      if (!changed) {
        sendJson(res, 409, { name: "ConflictError", message: "Inbox item is no longer pending or already has that delivery mode" });
        return;
      }
      if (body.delivery === "steer" && !activeRuns.has(sessionId)) {
        const controller = new AbortController();
        activeRuns.set(sessionId, controller);
        void startSessionInbox(sessionId, controller);
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && isPermissionListRequest) {
      sendJson(res, 200, { data: permissionBroker.list(sessionId) });
      return;
    }

    if (req.method === "GET" && isPermissionItemRequest) {
      const requestID = decodeURIComponent(promptSegments[5] ?? "");
      const request = permissionBroker.get(sessionId, requestID);
      if (!request) {
        sendJson(res, 404, { name: "PermissionNotFoundError", message: "Permission request not found" });
        return;
      }
      sendJson(res, 200, { data: request });
      return;
    }

    if (req.method === "POST" && isPermissionReplyRequest) {
      const body = await readBody(req);
      if (body.decision !== "once" && body.decision !== "always" && body.decision !== "reject") {
        sendJson(res, 400, { name: "InvalidRequestError", message: "decision must be once, always or reject" });
        return;
      }
      const requestID = decodeURIComponent(promptSegments[5] ?? "");
      const replied = permissionBroker.reply(sessionId, requestID, body.decision);
      if (!replied) {
        sendJson(res, 404, { name: "PermissionNotFoundError", message: "Permission request not found" });
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "POST" && isPermissionListRequest) {
      const body = await readBody(req);
      const actions: PermissionAction[] = [
        "edit", "write", "read", "glob", "grep", "skill", "bash", "webfetch", "websearch",
        "external_directory", "mcp", "task",
      ];
      if (typeof body.action !== "string" || !actions.includes(body.action as PermissionAction)) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "action is not a supported permission action" });
        return;
      }
      if (!Array.isArray(body.resources) || body.resources.length === 0 || body.resources.some((value) => typeof value !== "string")) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "resources must be a non-empty string array" });
        return;
      }
      const agent = session?.agent ? loadAgents(config, directory).get(session.agent) : undefined;
      const engine = new PermissionEngine(config, agent);
      const resources = body.resources as string[];
      const effects = resources.map((resource) => engine.resolve(body.action as PermissionAction, resource));
      const effect = effects.includes("deny") ? "deny" : effects.includes("ask") ? "ask" : "allow";
      const id = typeof body.id === "string" ? body.id : newId("perm");
      if (effect === "ask") {
        const save = Array.isArray(body.save) ? body.save.filter((value): value is string => typeof value === "string") : resources;
        const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
          ? body.metadata as Record<string, unknown>
          : undefined;
        permissionBroker.create({
          id,
          sessionID: sessionId,
          action: body.action,
          resources,
          save,
          ...(metadata ? { metadata } : {}),
          ...(body.source && typeof body.source === "object" ? { source: body.source as { type: "tool"; messageID: string; id: string } } : {}),
          ...(typeof body.message === "string" ? { message: body.message } : {}),
        });
      }
      sendJson(res, 200, { data: { id, effect } });
      return;
    }

    if (req.method === "POST" && isCommandRequest) {
      const body = await readBody(req, 25 * 1024 * 1024);
      if (typeof body.name !== "string" || typeof body.text !== "string") {
        sendJson(res, 400, { name: "InvalidRequestError", message: "name and text are required" });
        return;
      }
      const command = findCommand(loadCommands(directory), body.name);
      if (!command) {
        sendJson(res, 404, { name: "CommandNotFoundError", message: `Command not found: ${body.name}` });
        return;
      }
      if (body.delivery !== undefined && body.delivery !== null && body.delivery !== "steer" && body.delivery !== "queue") {
        sendJson(res, 400, { name: "InvalidRequestError", message: "delivery must be steer or queue" });
        return;
      }
      const files = Array.isArray(body.files) ? body.files : [];
      const agents = Array.isArray(body.agents) ? body.agents : [];
      const skills = Array.isArray(body.skills) ? body.skills : [];
      const payload: Record<string, unknown> = {
        text: renderCommand(command, body.text),
        ...(command.agent ? { agent: command.agent } : {}),
        ...(command.model ? { model: command.model } : {}),
        ...(files.length ? { files } : {}),
        ...(agents.length ? { agents } : {}),
        ...(skills.length ? { skills } : {}),
      };
      store.enqueueInbox({
        id: newId("msg"),
        sessionId,
        payload,
        delivery: body.delivery === "queue" ? "queue" : "steer",
      });
      const controller = activeRuns.get(sessionId);
      if (body.resume !== false && !controller) {
        const nextController = new AbortController();
        activeRuns.set(sessionId, nextController);
        void startSessionInbox(sessionId, nextController);
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "POST" && isSyntheticRequest) {
      const body = await readBody(req);
      if (typeof body.text !== "string" || !body.text.trim()) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "text is required" });
        return;
      }
      if (body.delivery !== undefined && body.delivery !== null && body.delivery !== "steer" && body.delivery !== "queue") {
        sendJson(res, 400, { name: "InvalidRequestError", message: "delivery must be steer or queue" });
        return;
      }
      const id = typeof body.id === "string" ? body.id : newId("msg");
      const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
        ? body.metadata as Record<string, unknown>
        : {};
      const item = store.enqueueInbox({
        id,
        sessionId,
        payload: {
          text: body.text,
          synthetic: true,
          ...(typeof body.description === "string" ? { description: body.description } : {}),
          ...(Object.keys(metadata).length ? { metadata } : {}),
        },
        delivery: body.delivery === "queue" ? "queue" : "steer",
      });
      const controller = activeRuns.get(sessionId);
      if (body.resume !== false && !controller) {
        const nextController = new AbortController();
        activeRuns.set(sessionId, nextController);
        void startSessionInbox(sessionId, nextController);
      }
      sendJson(res, 200, { data: protocolInboxItem(item) });
      return;
    }

    if (req.method === "POST" && isWaitRequest) {
      const waitSessionId = decodeURIComponent(promptSegments[4] ?? "");
      const waitSession = store.getSession(waitSessionId);
      if (!waitSession || !isSessionInDirectory(waitSession.directory)) {
        sendJson(res, 404, { name: "SessionNotFoundError", message: "Session not found" });
        return;
      }
      while (true) {
        const pending = activeRunPromises.get(waitSessionId);
        if (!pending) break;
        await pending;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "POST" && isInterruptRequest) {
      const controller = activeRuns.get(sessionId);
      const interrupted = Boolean(controller && !controller.signal.aborted);
      controller?.abort();
      permissionBroker.cancelSession(sessionId);
      if (url.searchParams.get("resume") === "true") resumeAfterInterrupt.add(sessionId);
      sendJson(res, 200, { interrupted });
      return;
    }

    if (req.method === "POST" && isPromptRequest) {
      const body = await readBody(req, 25 * 1024 * 1024);
      const prompt = typeof body.text === "string" ? body.text : "";
      if (!prompt.trim()) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "text is required" });
        return;
      }
      const files = Array.isArray(body.files) ? body.files : [];
      const agents = Array.isArray(body.agents) ? body.agents : [];
      const skills = Array.isArray(body.skills) ? body.skills : [];
      if (files.some((item) => !item || typeof item !== "object" || typeof (item as { uri?: unknown }).uri !== "string")) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "Each file attachment must include a uri" });
        return;
      }
      if (agents.some((item) => !item || typeof item !== "object" || typeof (item as { name?: unknown }).name !== "string")) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "Each agent attachment must include a name" });
        return;
      }
      if (skills.some((item) => !item || typeof item !== "object" || typeof (item as { id?: unknown }).id !== "string")) {
        sendJson(res, 400, { name: "InvalidRequestError", message: "Each skill attachment must include an id" });
        return;
      }
      if (body.delivery !== undefined && body.delivery !== "steer" && body.delivery !== "queue") {
        sendJson(res, 400, { name: "InvalidRequestError", message: "delivery must be steer or queue" });
        return;
      }
      const id = typeof body.id === "string" ? body.id : newId("msg");
      const delivery = body.delivery === "queue" ? "queue" : "steer";
      const modelValue = body.model && typeof body.model === "object"
        ? body.model as { providerID?: unknown; id?: unknown }
        : undefined;
      const model = typeof modelValue?.providerID === "string" && typeof modelValue.id === "string"
        ? modelValue.providerID + "/" + modelValue.id
        : typeof body.model === "string" ? body.model : undefined;
      const images = Array.isArray(body.images)
        ? body.images.filter((value): value is string => typeof value === "string")
        : [];
      const payload: Record<string, unknown> = {
        text: prompt,
        ...(images.length ? { images } : {}),
        ...(typeof body.agent === "string" ? { agent: body.agent } : {}),
        ...(model ? { model } : {}),
        ...(files.length ? { files } : {}),
        ...(agents.length ? { agents } : {}),
        ...(skills.length ? { skills } : {}),
        ...(body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
          ? { metadata: body.metadata }
          : {}),
      };
      const admitted = store.enqueueInbox({ id, sessionId, payload, delivery });
      const controller = activeRuns.get(sessionId);
      if (body.resume !== false && !controller) {
        const nextController = new AbortController();
        activeRuns.set(sessionId, nextController);
        void startSessionInbox(sessionId, nextController);
      } else if (controller?.signal.aborted) {
        const pending = activeRunPromises.get(sessionId);
        void pending?.finally(() => {
          if (!shuttingDown && !activeRuns.has(sessionId) && store.listInbox(sessionId).length > 0) {
            const nextController = new AbortController();
            activeRuns.set(sessionId, nextController);
            void startSessionInbox(sessionId, nextController);
          }
        });
      }
      sendJson(res, 200, { data: protocolInboxItem(admitted) });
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
      snapshots,
      config,
      activeSessionIds: [...activeRuns.entries()].filter(([, controller]) => !controller.signal.aborted).map(([sessionId]) => sessionId),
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
      const models = await providerCore.listModels();
      const data = models.map((model) => ({
        ref: model.ref,
        provider: model.providerID,
        id: model.id,
        name: model.name,
        attachment: model.attachment,
      }));
      sendJson(res, 200, { default: config.model ?? null, models: data });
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
      shuttingDown = true;
      permissionBroker.close();
      for (const controller of activeRuns.values()) controller.abort();
      eventHub.close();
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
      await Promise.all([...activeRunPromises.values()].map((pending) => pending.catch(() => undefined)));
      await Promise.all([...runtimes.values()].map(async (runtime) => (await runtime).close({ store: false }).catch(() => undefined)));
      await providerCore.close().catch(() => undefined);
      if (ownsStore) store.close();
    },
  };
}
