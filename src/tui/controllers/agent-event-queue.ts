import type { AgentEvent } from "../../core/agent/runtime.js";

/**
 * Buffers streaming runtime events until the TUI flushes them into its state.
 * Keeping this queue independent from React lets the runtime event pipeline
 * be tested and reused without coupling it to a screen component.
 */
export interface AgentEventQueue {
  readonly size: number;
  push(event: AgentEvent): void;
  take(): AgentEvent[];
  clear(): void;
}

export function createAgentEventQueue(): AgentEventQueue {
  let pending: AgentEvent[] = [];

  return {
    get size() {
      return pending.length;
    },
    push(event) {
      pending.push(event);
    },
    take() {
      const events = pending;
      pending = [];
      return events;
    },
    clear() {
      pending = [];
    },
  };
}
