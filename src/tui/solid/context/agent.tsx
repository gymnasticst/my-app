/** @jsxImportSource @opentui/solid */
import { createContext, onCleanup, useContext, type JSX, type ParentProps } from "solid-js";
import { createComponent } from "@opentui/solid";
import type { AgentEvent, AgentRuntime, RunInput, ShellRunInput } from "../../../core/agent/runtime.js";
import {
  createAgentController,
  type AgentController,
  type AgentControllerHandlers,
} from "../../controllers/agent-controller.js";

export interface AgentContextValue {
  run(request: RunInput, handlers: AgentControllerHandlers): Promise<void>;
  runShell(request: ShellRunInput, handlers: AgentControllerHandlers): Promise<void>;
  cancel(): void;
  abort(): void;
  subscribe(listener: (event: AgentEvent) => void): () => void;
  takeEvents(): AgentEvent[];
  clearEvents(): void;
}

const AgentContext = createContext<AgentContextValue>();

/**
 * Solid adapter for CodeAgent's existing AgentRuntime and framework-neutral
 * run controller. The provider owns cancellation and releases active work
 * when its route/application scope is disposed.
 */
export function AgentProvider(props: ParentProps<{ runtime: AgentRuntime }>) {
  const controller: AgentController = createAgentController();
  onCleanup(() => controller.dispose());

  const value: AgentContextValue = {
    run: (request, handlers) => controller.run(props.runtime, request, handlers),
    runShell: (request, handlers) => controller.runShell(props.runtime, request, handlers),
    cancel: controller.cancel,
    abort: controller.abort,
    subscribe: controller.subscribe,
    takeEvents: controller.takeEvents,
    clearEvents: controller.clearEvents,
  };

  return createComponent(AgentContext.Provider, { value, get children() { return props.children; } }) as unknown as JSX.Element;
}

export function useAgent(): AgentContextValue {
  const value = useContext(AgentContext);
  if (!value) throw new Error("useAgent must be used inside AgentProvider");
  return value;
}
