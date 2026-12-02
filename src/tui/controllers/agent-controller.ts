import type { AgentRuntime, RunInput } from "../../core/agent/runtime.js";
import type { AgentEvent } from "../../core/agent/runtime.js";
import { createAgentEventQueue } from "./agent-event-queue.js";
import { executeAgentRun, type AgentRunHandlers } from "./agent-runner.js";
import { createAgentRunControl } from "./agent-run-control.js";

export type AgentControllerHandlers = Omit<AgentRunHandlers, "isCurrent" | "onFinally"> & {
  onFinally: () => void;
};

/**
 * Coordinates one active backend run and its ordered event buffer without
 * depending on React, Solid, or terminal rendering.
 */
export function createAgentController() {
  const control = createAgentRunControl();
  const events = createAgentEventQueue();

  return {
    run(runtime: AgentRuntime, request: RunInput, handlers: AgentControllerHandlers): Promise<void> {
      const token = control.begin();
      return executeAgentRun(runtime, { ...request, signal: token.controller.signal }, {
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
    enqueue(event: AgentEvent): void {
      events.push(event);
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
