import { AgentRuntime } from "../../core/agent/runtime.js";
import type { AgentEvent, AgentRuntimeOptions } from "../../core/agent/runtime.js";

export type AgentRuntimeFactory = (options: AgentRuntimeOptions) => Promise<AgentRuntime>;

export type AgentRuntimeStatus =
  | { state: "idle" }
  | { state: "starting" }
  | { state: "ready"; runtime: AgentRuntime }
  | { state: "failed"; error: unknown }
  | { state: "stopped" };

export interface AgentRuntimeController {
  getSnapshot(): AgentRuntimeStatus;
  subscribe(listener: () => void): () => void;
  start(options: AgentRuntimeOptions): Promise<AgentRuntime | undefined>;
  getRuntime(): AgentRuntime | undefined;
  stop(options?: { store?: boolean }): Promise<void>;
}

/**
 * Owns AgentRuntime creation and teardown outside the rendering framework.
 * Late creations are closed instead of becoming active after disposal/restart.
 */
export function createAgentRuntimeController(
  factory: AgentRuntimeFactory = (options) => AgentRuntime.create(options),
): AgentRuntimeController {
  let generation = 0;
  let status: AgentRuntimeStatus = { state: "idle" };
  let runtime: AgentRuntime | undefined;
  const listeners = new Set<() => void>();

  const publish = (next: AgentRuntimeStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async start(options) {
      const token = ++generation;
      const previous = runtime;
      runtime = undefined;
      if (previous) await previous.close({ store: false });
      publish({ state: "starting" });
      try {
        const created = await factory(options);
        if (token !== generation) {
          await created.close({ store: false });
          return undefined;
        }
        runtime = created;
        publish({ state: "ready", runtime: created });
        return created;
      } catch (error) {
        if (token === generation) publish({ state: "failed", error });
        throw error;
      }
    },
    getRuntime: () => runtime,
    async stop(closeOptions = { store: false }) {
      generation += 1;
      const current = runtime;
      runtime = undefined;
      publish({ state: "stopped" });
      if (current) await current.close(closeOptions);
    },
  };
}

export type AgentRuntimeEvent = AgentEvent;
