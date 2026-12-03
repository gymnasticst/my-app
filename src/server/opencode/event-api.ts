import { createHash } from "node:crypto";
import type { AgentEvent } from "../../core/agent/runtime.js";
import type { Session, SessionMessage, ToolPart } from "../../core/session/model.js";
import { newId } from "../../util/ids.js";

interface EventPayload {
  type: string;
  data: Record<string, unknown>;
}

interface Subscriber {
  controller: ReadableStreamDefaultController<Uint8Array>;
  types?: Set<string>;
}

function projectId(directory: string): string {
  return "prj_" + createHash("sha1").update(directory).digest("hex").slice(0, 16);
}

function modelRef(value?: string): { id: string; providerID: string } | undefined {
  if (!value) return undefined;
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return undefined;
  return { providerID: value.slice(0, slash), id: value.slice(slash + 1) };
}

function toolInput(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : { value };
}

function mapEvent(event: AgentEvent, directory: string, failed: Set<string>): EventPayload | undefined {
  const sessionID = event.sessionId;
  switch (event.type) {
    case "session.created": {
      const session = event.session;
      return {
        type: "session.created",
        data: {
          sessionID,
          projectID: projectId(directory),
          location: { directory },
          slug: session.id,
          ...(session.title ? { title: session.title } : {}),
          ...(session.parentId ? { parentID: session.parentId } : {}),
          ...(session.agent ? { agent: session.agent } : {}),
          ...(modelRef(session.model) ? { model: modelRef(session.model) } : {}),
          version: "1",
        },
      };
    }
    case "message.started": {
      const message = event.message;
      const model = modelRef(message.model);
      if (!model) return undefined;
      return {
        type: "session.step.started",
        data: {
          sessionID,
          assistantMessageID: message.id,
          agent: message.agent ?? "build",
          model,
          started: message.createdAt,
        },
      };
    }
    case "text.delta":
      return {
        type: "session.text.delta",
        data: { sessionID, assistantMessageID: event.messageId, ordinal: event.partIndex, delta: event.delta },
      };
    case "reasoning.delta":
      return {
        type: "session.reasoning.delta",
        data: { sessionID, assistantMessageID: event.messageId, ordinal: event.partIndex, delta: event.delta },
      };
    case "tool.started":
      return {
        type: "session.tool.called",
        data: {
          sessionID,
          assistantMessageID: event.messageId,
          id: event.part.callId,
          name: event.part.name,
          input: toolInput(event.part.input),
          executed: false,
        },
      };
    case "tool.output":
      return {
        type: "session.tool.progress",
        data: {
          sessionID,
          assistantMessageID: event.messageId,
          id: toolId(event),
          metadata: { output: event.delta },
        },
      };
    case "tool.updated": {
      const part = event.part;
      if (part.status === "completed") {
        return {
          type: "session.tool.success",
          data: {
            sessionID,
            assistantMessageID: event.messageId,
            id: part.callId,
            content: [{ type: "text", text: part.output ?? "" }],
            ...(part.metadata ? { metadata: part.metadata } : {}),
            executed: true,
          },
        };
      }
      if (part.status === "error" || part.status === "denied") {
        return {
          type: "session.tool.failed",
          data: {
            sessionID,
            assistantMessageID: event.messageId,
            id: part.callId,
            error: { type: part.status === "denied" ? "PermissionDenied" : "ToolError", message: part.error ?? part.output ?? "Tool failed" },
            content: [{ type: "text", text: part.output ?? "" }],
            ...(part.metadata ? { metadata: part.metadata } : {}),
            executed: part.status !== "denied",
          },
        };
      }
      return undefined;
    }
    case "message.completed": {
      const message = event.message;
      const usage = message.usage;
      return {
        type: "session.step.ended",
        data: {
          sessionID,
          assistantMessageID: message.id,
          finish: "stop",
          cost: 0,
          tokens: {
            input: usage?.input ?? 0,
            output: usage?.output ?? 0,
            reasoning: 0,
            cache: { read: usage?.cacheRead ?? 0, write: usage?.cacheWrite ?? 0 },
          },
        },
      };
    }
    case "error":
      failed.add(sessionID);
      return {
        type: "session.execution.failed",
        data: { sessionID, error: { type: event.code ?? "AgentError", message: event.error } },
      };
    case "idle":
      if (failed.delete(sessionID)) return undefined;
      return { type: "session.execution.succeeded", data: { sessionID } };
    default:
      return undefined;
  }
}

function toolId(event: Extract<AgentEvent, { type: "tool.output" }>): string {
  return `${event.messageId}:${event.partIndex}`;
}

/** Volatile OpenCode-compatible SSE event feed for the active project location. */
export function createOpenCodeEventHub(directory: string) {
  const encoder = new TextEncoder();
  const subscribers = new Set<Subscriber>();
  const failedSessions = new Set<string>();

  const frame = (type: string, data: Record<string, unknown>) => encoder.encode(
    "data: " + JSON.stringify({
      id: newId("evt"),
      created: Date.now(),
      type,
      location: { directory },
      data,
    }) + "\n\n",
  );

  const publish = (event: AgentEvent) => {
    const payload = mapEvent(event, directory, failedSessions);
    if (!payload) return;
    const bytes = frame(payload.type, payload.data);
    for (const subscriber of subscribers) {
      if (subscriber.types && !subscriber.types.has(payload.type)) continue;
      try {
        subscriber.controller.enqueue(bytes);
      } catch {
        subscribers.delete(subscriber);
      }
    }
  };

  const subscribe = (url: URL): Response => {
    const requested = url.searchParams.getAll("types");
    const types = requested.length ? new Set(requested) : undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const subscriber: Subscriber = { controller, ...(types ? { types } : {}) };
        subscribers.add(subscriber);
        controller.enqueue(frame("server.connected", {}));
      },
      cancel() {
        for (const subscriber of subscribers) {
          if (subscriber.controller === this) subscribers.delete(subscriber);
        }
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  };

  const close = () => {
    for (const subscriber of subscribers) {
      try {
        subscriber.controller.close();
      } catch {
        // The client may already have disconnected.
      }
    }
    subscribers.clear();
  };

  return { publish, subscribe, close };
}
