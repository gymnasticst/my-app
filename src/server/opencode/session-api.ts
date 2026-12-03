import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import type { Config } from "../../core/config/schema.js";
import type { ProviderRegistry } from "../../core/providers/registry.js";
import { loadAgents } from "../../core/agent/agents.js";
import { newId } from "../../util/ids.js";
import type { Session, SessionMessage } from "../../core/session/model.js";
import type { SessionStore } from "../../core/session/db.js";
import type { SnapshotStore } from "../../core/session/snapshots.js";
import { createSessionDiff } from "./session-diff.js";
import { appPaths, ensureDir } from "../../util/paths.js";
import type { VERSION } from "../../brand.js";

export interface OpenCodeSessionApiOptions {
  method: string;
  url: URL;
  body?: Record<string, unknown>;
  directory: string;
  serverUrl: string;
  version: typeof VERSION;
  store: SessionStore;
  snapshots: SnapshotStore;
  providers: ProviderRegistry;
  config: Config;
  activeSessionIds?: string[];
}

function projectId(directory: string): string {
  return "prj_" + createHash("sha1").update(resolve(directory)).digest("hex").slice(0, 16);
}

function modelRef(ref: string, providers: ProviderRegistry) {
  const model = providers.splitModelRef(ref);
  return { id: model.model, providerID: model.provider };
}

function sessionInfo(session: Session, options: OpenCodeSessionApiOptions) {
  const messages = options.store.listMessages(session.id);
  const tokens = messages.reduce(
    (total, message) => ({
      input: total.input + (message.usage?.input ?? 0),
      output: total.output + (message.usage?.output ?? 0),
      reasoning: total.reasoning,
      cache: {
        read: total.cache.read + (message.usage?.cacheRead ?? 0),
        write: total.cache.write + (message.usage?.cacheWrite ?? 0),
      },
    }),
    { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  );
  const result: Record<string, unknown> = {
    id: session.id,
    projectID: projectId(session.directory),
    cost: 0,
    tokens,
    time: { created: session.createdAt, updated: session.updatedAt },
    location: { directory: session.directory },
    title: session.title,
  };
  if (session.parentId) result.parentID = session.parentId;
  if (session.agent) result.agent = session.agent;
  const ref = session.model ?? options.config.model;
  if (ref) result.model = modelRef(ref, options.providers);
  return result;
}

function assistantContent(message: SessionMessage): Array<Record<string, unknown>> {
  return message.parts.flatMap<Record<string, unknown>>((part) => {
    if (part.type === "text") return [{ type: "text", text: part.text }];
    if (part.type === "reasoning") return [{ type: "reasoning", text: part.text }];
    if (part.type !== "tool") return [];
    const input = part.input && typeof part.input === "object" && !Array.isArray(part.input)
      ? part.input as Record<string, unknown>
      : { value: part.input };
    const state = part.status === "completed"
      ? { status: "completed", input, content: [{ type: "text", text: part.output ?? "" }], metadata: part.metadata ?? {} }
      : part.status === "error" || part.status === "denied"
        ? { status: "error", input, error: { name: "ToolError", message: part.error ?? "Tool execution failed" }, content: [{ type: "text", text: part.output ?? "" }], metadata: part.metadata ?? {} }
        : { status: "running", input, metadata: part.metadata ?? {} };
    return [{
      type: "tool",
      id: part.callId,
      name: part.name,
      executed: part.status === "completed" || part.status === "error",
      state,
      time: { created: part.startedAt ?? message.createdAt, ...(part.startedAt ? { ran: part.startedAt } : {}), ...(part.endedAt ? { completed: part.endedAt } : {}) },
    }];
  });
}

function sessionMessage(message: SessionMessage, session: Session, options: OpenCodeSessionApiOptions) {
  if (message.role === "user") {
    const synthetic = message.metadata?.synthetic === true;
    const metadata = message.metadata ? { ...message.metadata } : undefined;
    if (metadata) {
      delete metadata.synthetic;
      delete metadata.description;
    }
    return {
      id: message.id,
      time: { created: message.createdAt },
      type: synthetic ? "synthetic" : "user",
      text: message.text ?? message.parts.filter((part) => part.type === "text").map((part) => part.text).join("\n"),
      ...(synthetic && typeof message.metadata?.description === "string" ? { description: message.metadata.description } : {}),
      ...(message.files?.length ? { files: message.files } : {}),
      ...(message.agents?.length ? { agents: message.agents } : {}),
      ...(message.skills?.length ? { skills: message.skills } : {}),
      ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
    };
  }
  const ref = message.model ?? session.model ?? options.config.model;
  if (!ref) throw new Error("Cannot expose an assistant message without its model reference");
  return {
    id: message.id,
    time: { created: message.createdAt, ...(message.completedAt ? { completed: message.completedAt } : {}) },
    type: "assistant",
    agent: message.agent ?? session.agent ?? options.config.default_agent ?? "build",
    model: modelRef(ref, options.providers),
    content: assistantContent(message),
    ...(message.usage ? {
      tokens: {
        input: message.usage.input ?? 0,
        output: message.usage.output ?? 0,
        reasoning: 0,
        cache: { read: message.usage.cacheRead ?? 0, write: message.usage.cacheWrite ?? 0 },
      },
    } : {}),
  };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function notFound(): Response {
  return json({ name: "NotFoundError", message: "Session not found" }, 404);
}

/** OpenCode protocol session routes, ported against the pinned upstream OpenAPI contract. */
export function handleOpenCodeSessionApi(options: OpenCodeSessionApiOptions): Response | undefined {
  const { method, url, directory, store } = options;
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (method === "GET" && path === "/api/info") {
    const tmp = ensureDir(join(appPaths().cacheDir, "tmp"));
    return json({
      version: options.version,
      pid: process.pid,
      hostname: hostname(),
      urls: [options.serverUrl],
      paths: { tmp },
      capabilities: { persistentPty: false },
    });
  }

  if (path === "/api/session/active" && method === "GET") {
    const data = Object.fromEntries((options.activeSessionIds ?? []).map((id) => [id, { type: "running" }]));
    return json({ data });
  }

  if (path === "/api/session" && method === "GET") {
    const requestedDirectory = url.searchParams.get("directory") ?? directory;
    if (resolve(requestedDirectory) !== resolve(directory)) return json({ data: [], cursor: { previous: null, next: null } });
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 200);
    const sessions = store.listSessions({ directory, limit, search: url.searchParams.get("search") ?? undefined });
    return json({ data: sessions.map((session) => sessionInfo(session, options)), cursor: { previous: null, next: null } });
  }

  if (path === "/api/session" && method === "POST") {
    const body = options.body ?? {};
    const requestedDirectory = (body.location as { directory?: unknown } | undefined)?.directory;
    if (requestedDirectory !== undefined && (typeof requestedDirectory !== "string" || resolve(requestedDirectory) !== resolve(directory))) {
      return json({ name: "LocationNotFoundError", message: "Location is not available on this server" }, 404);
    }
    const parentID = typeof body.parentID === "string" ? body.parentID : undefined;
    if (parentID) {
      const parent = store.getSession(parentID);
      if (!parent || resolve(parent.directory) !== resolve(directory)) return notFound();
    }
    const requestedId = typeof body.id === "string" ? body.id : undefined;
    if (requestedId) {
      const existing = store.getSession(requestedId);
      if (existing) {
        if (resolve(existing.directory) !== resolve(directory)) return notFound();
        return json({ data: sessionInfo(existing, options) });
      }
    }
    const model = body.model && typeof body.model === "object"
      ? body.model as { providerID?: unknown; id?: unknown }
      : undefined;
    const modelValue = typeof model?.providerID === "string" && typeof model.id === "string"
      ? model.providerID + "/" + model.id
      : typeof body.model === "string" ? body.model : options.config.model;
    const session = store.createSession({
      directory,
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.agent === "string" ? { agent: body.agent } : {}),
      ...(typeof modelValue === "string" ? { model: modelValue } : {}),
      ...(parentID ? { parentId: parentID } : {}),
      ...(requestedId ? { id: requestedId } : {}),
    });
    return json({ data: sessionInfo(session, options) });
  }

  const sessionMatch = /^\/api\/session\/([^/]+)(?:\/(message)(?:\/([^/]+))?|\/(agent|model|fork|context|diff))?$/.exec(path);
  if (!sessionMatch) return undefined;
  const id = decodeURIComponent(sessionMatch[1]!);
  const session = store.getSession(id);
  if (!session || resolve(session.directory) !== resolve(directory)) return notFound();

  if (sessionMatch[2] === "message" && method === "GET") {
    const messageID = sessionMatch[3] ? decodeURIComponent(sessionMatch[3]) : undefined;
    if (messageID) {
      const message = store.getMessage(messageID);
      if (!message || message.sessionId !== id) {
        return json({ name: "MessageNotFoundError", message: "Message not found" }, 404);
      }
      return json({ data: sessionMessage(message, session, options) });
    }
    const messages = store.listMessages(id).map((message) => sessionMessage(message, session, options));
    return json({ data: messages, cursor: { previous: null, next: null } });
  }

  const action = sessionMatch[4];
  if (action === "context" && method === "GET") {
    const messages = store.listMessages(id).map((message) => sessionMessage(message, session, options));
    return json({ data: messages });
  }

  if (action === "diff" && method === "GET") {
    const rawContext = url.searchParams.get("context");
    let context: number | undefined;
    if (rawContext !== null) {
      if (!/^\\d+$/.test(rawContext) || !Number.isSafeInteger(Number(rawContext))) {
        return json({ name: "InvalidRequestError", message: "context must be a non-negative integer" }, 400);
      }
      context = Number(rawContext);
    }
    const result = createSessionDiff({
      session,
      messages: store.listMessages(id),
      snapshots: options.snapshots,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      context,
    });
    if ("error" in result) return json(result.error, result.error.status);
    return json({ data: result.data });
  }
  if (action === "agent" && method === "POST") {
    const agent = options.body?.agent;
    if (typeof agent !== "string" || !loadAgents(options.config, directory).has(agent)) {
      return json({ name: "InvalidRequestError", message: "agent must identify an available agent" }, 400);
    }
    store.updateSession(id, { agent });
    return new Response(null, { status: 204 });
  }

  if (action === "model" && method === "POST") {
    const value = options.body?.model;
    const model = value && typeof value === "object"
      ? value as { providerID?: unknown; id?: unknown }
      : undefined;
    if (typeof model?.providerID !== "string" || typeof model.id !== "string") {
      return json({ name: "InvalidRequestError", message: "model.providerID and model.id are required" }, 400);
    }
    try {
      const ref = model.providerID + "/" + model.id;
      options.providers.resolveModel(ref);
      store.updateSession(id, { model: ref });
    } catch (error) {
      return json({ name: "InvalidRequestError", message: error instanceof Error ? error.message : "Unknown model" }, 400);
    }
    return new Response(null, { status: 204 });
  }

  if (action === "fork" && method === "POST") {
    const before = options.body?.before;
    if (before !== undefined && before !== null && typeof before !== "string") {
      return json({ name: "InvalidRequestError", message: "before must be a message ID or null" }, 400);
    }
    const messages = store.listMessages(id);
    let end = messages.length;
    if (typeof before === "string") {
      const index = messages.findIndex((message) => message.id === before);
      if (index < 0) return json({ name: "MessageNotFoundError", message: "Message not found" }, 404);
      end = index;
    }
    if (end === 0) {
      return json({ name: "InvalidRequestError", message: "Cannot fork an empty session history" }, 400);
    }
    const child = store.createSession({
      directory: session.directory,
      title: session.title,
      agent: session.agent,
      model: session.model,
      parentId: session.id,
    });
    if (session.summary || session.todo) {
      store.updateSession(child.id, {
        ...(session.summary ? { summary: session.summary } : {}),
        ...(session.todo ? { todo: session.todo } : {}),
      });
    }
    for (const message of messages.slice(0, end)) {
      store.appendMessage({
        ...message,
        id: newId("msg"),
        sessionId: child.id,
      });
    }
    return json({ data: sessionInfo(store.requireSession(child.id), options) });
  }
  if (!sessionMatch[2] && method === "GET") return json({ data: sessionInfo(session, options) });
  if (!sessionMatch[2] && method === "DELETE") {
    store.deleteSession(id);
    return new Response(null, { status: 204 });
  }
  if (!sessionMatch[2] && method === "PATCH") {
    const title = options.body?.title;
    if (title !== undefined && typeof title !== "string") return json({ name: "InvalidRequestError", message: "title must be a string" }, 400);
    if (typeof title === "string") store.updateSession(id, { title });
    return new Response(null, { status: 204 });
  }
  return undefined;
}
