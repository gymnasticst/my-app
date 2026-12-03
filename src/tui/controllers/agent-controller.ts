import type { AgentEvent, AgentRuntime, RunInput, RunResult, ShellRunInput } from "../../core/agent/runtime.js";
import { createAgentEventQueue } from "./agent-event-queue.js";
import { executeAgentRun, executeAgentShell } from "./agent-runner.js";
import { createAgentRunControl } from "./agent-run-control.js";
import { EventBus } from "../../core/events/bus.js";

export interface AgentControllerHandlers {
  onSuccess: (result: RunResult) => void;
  onError: (error: unknown) => void;
  onFinally: () => void;
  onEvent?: (event: AgentEvent) => void;
}

/**
 * Coordinates one active backend run and its ordered event buffer without
 * depending on React, Solid, or terminal rendering.
 */
export function createAgentController() {
  const control = createAgentRunControl();
  const events = createAgentEventQueue();
  let disposed = false;
  const listeners = new EventBus<AgentEvent>((error) => {
    process.emitWarning(error instanceof Error ? error : new Error(String(error)), {
      type: "AgentEventListenerWarning",
    });
  });

  const publish = (event: AgentEvent) => {
    if (disposed) return;
    events.push(event);
    listeners.publish(event);
  };

  return {
    run(runtime: AgentRuntime, request: RunInput, handlers: AgentControllerHandlers): Promise<void> {
      if (disposed) return Promise.reject(new Error("Agent controller has been disposed."));
      const token = control.begin();
      return executeAgentRun(runtime, {
        ...request,
        signal: token.controller.signal,
        onEvent: (event) => {
          if (!token.isCurrent()) return;
          publish(event);
          handlers.onEvent?.(event);
        },
      }, {
        isCurrent: token.isCurrent,
        onSuccess: handlers.onSuccess,
        onError: handlers.onError,
        onFinally: () => {
          control.finish(token);
          handlers.onFinally();
        },
      });
    },
    runShell(runtime: AgentRuntime, request: ShellRunInput, handlers: AgentControllerHandlers): Promise<void> {
      if (disposed) return Promise.reject(new Error("Agent controller has been disposed."));
      const token = control.begin();
      return executeAgentShell(runtime, {
        ...request,
        signal: token.controller.signal,
        onEvent: (event) => {
          if (!token.isCurrent()) return;
          publish(event);
          handlers.onEvent?.(event);
        },
      }, {
        isCurrent: token.isCurrent,
        onSuccess: handlers.onSuccess,
        onError: handlers.onError,
        onFinally: () => {
          control.finish(token);
          handlers.onFinally();
        },
      });
    },
    cancel(): void {
      control.cancel();
    },
    abort(): void {
      control.abort();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      control.abort();
      listeners.close();
      events.clear();
    },
    enqueue(event: AgentEvent): void {
      publish(event);
    },
    subscribe(listener: (event: AgentEvent) => void): () => void {
      return listeners.subscribe(listener);
    },
    takeEvents(): AgentEvent[] {
      return events.take();
    },
    clearEvents(): void {
      events.clear();
    },
  };
}

export type AgentController = ReturnType<typeof createAgentController>;
