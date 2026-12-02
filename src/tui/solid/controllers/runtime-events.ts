import { onCleanup, type Setter } from "solid-js";
import type { AgentContextValue } from "../context/agent.js";
import type { RouteContextValue } from "../context/route.js";
import type { SessionContextValue } from "../context/session.js";
import type { TodoItem, SessionMessage } from "../../../core/session/model.js";
import { applyAgentEvent } from "../../events.js";

export interface AgentRuntimeEventDependencies {
  agent: AgentContextValue;
  session: SessionContextValue;
  route: RouteContextValue;
  completionController: { invalidate(): void };
  setOpenSessionIds: Setter<string[]>;
  setTodos: Setter<TodoItem[]>;
  setActivity: Setter<string>;
  setError: Setter<string | undefined>;
  setBusy: Setter<boolean>;
  setMessages: Setter<SessionMessage[]>;
}

/** Bridges AgentRuntime events into the active Solid session view. */
export function registerAgentRuntimeEvents(deps: AgentRuntimeEventDependencies): void {
  const { agent, session, route, completionController, setOpenSessionIds, setTodos, setActivity, setError, setBusy, setMessages } = deps;
  const unsubscribe = agent.subscribe((event) => {
    if (event.type === "session.created") {
      session.refresh();
      session.select(event.sessionId);
      setOpenSessionIds((ids) => ids.includes(event.sessionId) ? ids : [...ids, event.sessionId].slice(-10));
      route.navigate({ type: "session", sessionId: event.sessionId });
      return;
    }
    if (event.type === "session.updated") {
      session.refresh();
      return;
    }
    if (event.type === "todo.updated") {
      if (event.sessionId === session.activeSession?.id) setTodos(event.todo);
      return;
    }
    if (event.type === "message.started") {
      if (event.sessionId === session.activeSession?.id) setActivity("Thinking…");
    }
    if (event.type === "tool.started") {
      if (event.sessionId === session.activeSession?.id) setActivity("Running " + (event.part.title ?? event.part.name) + "…");
    } else if (event.type === "tool.updated") {
      completionController.invalidate();
      if (event.sessionId === session.activeSession?.id) {
        setActivity(event.part.status === "completed" ? "Processing results…" : "Running " + (event.part.title ?? event.part.name) + "…");
      }
    } else if (event.type === "text.delta") {
      if (event.sessionId === session.activeSession?.id) setActivity("Generating response…");
    } else if (event.type === "message.completed") {
      if (event.sessionId === session.activeSession?.id) setActivity("Finalizing…");
    }
    if (event.type === "error") {
      if (event.sessionId === session.activeSession?.id) setError(event.error);
      return;
    }
    if (event.type === "idle") {
      if (event.sessionId === session.activeSession?.id) {
        setBusy(false);
        setActivity("");
      }
      return;
    }
    if (!("sessionId" in event) || event.sessionId !== session.activeSession?.id) return;
    setMessages((current) => applyAgentEvent(current, event));
    if (event.type === "message.completed") {
      session.refresh();
      setMessages([...session.messages]);
    }
  
  });
  onCleanup(unsubscribe);
}
