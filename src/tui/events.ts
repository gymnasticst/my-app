import type { AgentEvent } from "../core/agent/runtime.js";
import type { Part, SessionMessage } from "../core/session/model.js";

function patchPart(
  messages: SessionMessage[],
  messageId: string,
  partIndex: number,
  make: (part: Part | undefined) => Part,
): SessionMessage[] {
  const index = messages.findIndex((message) => message.id === messageId);
  if (index === -1) return messages;
  const message = messages[index];
  if (!message) return messages;
  const parts = message.parts.slice();
  while (parts.length <= partIndex) parts.push({ type: "text", text: "" });
  parts[partIndex] = make(parts[partIndex]);
  const next = messages.slice();
  next[index] = { ...message, parts };
  return next;
}

/** Apply a streaming agent event immutably to the visible session transcript. */
export function applyAgentEvent(messages: SessionMessage[], event: AgentEvent): SessionMessage[] {
  switch (event.type) {
    case "message.started": {
      if (messages.some((message) => message.id === event.message.id)) return messages;
      return [...messages, event.message];
    }
    case "message.completed": {
      const index = messages.findIndex((message) => message.id === event.message.id);
      if (index === -1) return [...messages, event.message];
      const next = messages.slice();
      next[index] = event.message;
      return next;
    }
    case "text.delta":
      return patchPart(messages, event.messageId, event.partIndex, (part) => ({
        type: "text",
        text: `${part && part.type === "text" ? part.text : ""}${event.delta}`,
      }));
    case "reasoning.delta":
      return patchPart(messages, event.messageId, event.partIndex, (part) => ({
        type: "reasoning",
        text: `${part && part.type === "reasoning" ? part.text : ""}${event.delta}`,
      }));
    case "tool.started":
    case "tool.updated":
      return patchPart(messages, event.messageId, event.partIndex, () => event.part);
    case "tool.output":
      return patchPart(messages, event.messageId, event.partIndex, (part) =>
        part && part.type === "tool"
          ? { ...part, output: `${part.output ?? ""}${event.delta}` }
          : {
              type: "tool",
              callId: "",
              name: "tool",
              input: {},
              status: "running",
              output: event.delta,
            },
      );
    default:
      return messages;
  }
}
