import type { AgentEvent } from "../../core/agent/runtime.js";
import type { TodoItem } from "../../core/session/model.js";

export interface AgentEventHandlerOptions {
  currentSessionId(): string | undefined;
  onSessionCreated(event: Extract<AgentEvent, { type: "session.created" }>): void;
  onSessionUpdated(event: Extract<AgentEvent, { type: "session.updated" }>): void;
  onTodoUpdated(todo: TodoItem[]): void;
  onError(error: string): void;
  onIdle(): void;
  onTranscriptEvent(event: AgentEvent): void;
  onMessageCompleted(): void;
}

/** Routes runtime events to the active TUI session without owning UI state. */
export function createAgentEventHandler(options: AgentEventHandlerOptions) {
  return (event: AgentEvent): void => {
    if (event.type === "session.created") {
      options.onSessionCreated(event);
      return;
    }
    if (event.type === "session.updated") {
      if (event.sessionId === options.currentSessionId()) options.onSessionUpdated(event);
      return;
    }
    if (event.type === "todo.updated") {
      if (event.sessionId === options.currentSessionId()) options.onTodoUpdated(event.todo);
      return;
    }
    if (event.type === "error") {
      if (event.sessionId === options.currentSessionId()) options.onError(event.error);
      return;
    }
    if (event.type === "idle") {
      if (event.sessionId === options.currentSessionId()) options.onIdle();
      return;
    }
    if (event.sessionId !== options.currentSessionId()) return;

    options.onTranscriptEvent(event);
    if (event.type === "message.completed") options.onMessageCompleted();
  };
}
