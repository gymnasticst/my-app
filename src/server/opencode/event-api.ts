import type { AgentEvent } from "../../core/agent/runtime.js";
import { newId } from "../../util/ids.js";

interface EventPayload {
  type: string;
  data: Record<string, unknown>;
}

interface Subscriber {
  controller: ReadableStreamDefaultController<Uint8Array>;
  types?: Set<string>;
}

function toolId(messageId: string, partIndex: number): string {
  return `${messageId}:${partIndex}`;
}

function toolInput(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : { value };
}

/**
 * Translate only volatile runtime events here. Durable OpenCode events require
 * the persisted event-log sequence/version contract and must not be fabricated
 * from transient callbacks.
 */
function mapEvent(event: AgentEvent): EventPayload | undefined {
  const sessionID = event.sessionId;
  switch (event.type) {
    case "message.started":
      return { type: "session.status", data: { sessionID, status: { type: "busy" } } };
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
        type: "session.tool.progress",
        data: {
          sessionID,
          assistantMessageID: event.messageId,
          id: toolId(event.messageId, event.partIndex),
          metadata: { status: "running", name: event.part.name, input: toolInput(event.part.input) },
        },
      };
    case "tool.output":
      return {
        type: "session.tool.progress",
        data: {
          sessionID,
          assistantMessageID: event.messageId,
          id: toolId(event.messageId, event.partIndex),
          metadata: { output: event.delta },
        },
      };
    case "tool.updated":
      return {
        type: "session.tool.progress",
        data: {
          sessionID,
          assistantMessageID: event.messageId,
          id: toolId(event.messageId, event.partIndex),
          metadata: {
            status: event.part.status,
            ...(event.part.output !== undefined ? { output: event.part.output } : {}),
            ...(event.part.error !== undefined ? { error: event.part.error } : {}),
          },
        },
      };
    case "error":
      return undefined;
    case "idle":
      return { type: "session.idle", data: { sessionID } };
    default:
      return undefined;
  }
}

/** Volatile OpenCode-compatible SSE event feed for the active project location. */
export function createOpenCodeEventHub(directory: string) {
  const encoder = new TextEncoder();
  const subscribers = new Set<Subscriber>();

  const frame = (type: string, data: Record<string, unknown>) => {
    const id = newId("evt");
    const event = type === "server.connected"
      ? { id, type, data }
      : { id, created: Date.now(), type, location: { directory }, data };
    return encoder.encode("data: " + JSON.stringify(event) + "\n\n");
  };

  const broadcast = (type: string, data: Record<string, unknown>) => {
    const bytes = frame(type, data);
    for (const subscriber of subscribers) {
      if (subscriber.types && !subscriber.types.has(type)) continue;
      try {
        subscriber.controller.enqueue(bytes);
      } catch {
        subscribers.delete(subscriber);
      }
    }
  };

  const publish = (event: AgentEvent) => {
    const payload = mapEvent(event);
    if (!payload) return;
    broadcast(payload.type, payload.data);
  };

  const publishProtocol = (type: string, data: Record<string, unknown>) => {
    broadcast(type, data);
  };

  const subscribe = (url: URL): Response => {
    const requested = url.searchParams.getAll("types");
    const types = requested.length ? new Set(requested) : undefined;
    let subscriber: Subscriber | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        subscriber = { controller, ...(types ? { types } : {}) };
        subscribers.add(subscriber);
        controller.enqueue(frame("server.connected", { stream: newId("stream") }));
      },
      cancel() {
        if (subscriber) subscribers.delete(subscriber);
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff",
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

  return { publish, publishProtocol, subscribe, close };
}
