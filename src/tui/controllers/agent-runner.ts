import type { AgentRuntime } from "../../core/agent/runtime.js";

type AgentRunRequest = Parameters<AgentRuntime["run"]>[0];
type AgentRunResult = Awaited<ReturnType<AgentRuntime["run"]>>;

export interface AgentRunHandlers {
  isCurrent: () => boolean;
  onSuccess: (result: AgentRunResult) => void;
  onError: (error: unknown) => void;
  onFinally: () => void;
}

/** Runs one backend task and centralizes stale-run, error, and completion handling. */
export async function executeAgentRun(
  runtime: AgentRuntime,
  request: AgentRunRequest,
  handlers: AgentRunHandlers,
): Promise<void> {
  try {
    const result = await runtime.run(request);
    if (!handlers.isCurrent()) return;
    handlers.onSuccess(result);
  } catch (error) {
    if (!handlers.isCurrent()) return;
    handlers.onError(error);
  } finally {
    if (handlers.isCurrent()) handlers.onFinally();
  }
}

type AgentShellRequest = Parameters<AgentRuntime["runShellCommand"]>[0];

/** Runs one user-entered shell command through the runtime with the same stale-run guard. */
export async function executeAgentShell(
  runtime: AgentRuntime,
  request: AgentShellRequest,
  handlers: AgentRunHandlers,
): Promise<void> {
  try {
    const result = await runtime.runShellCommand(request);
    if (!handlers.isCurrent()) return;
    handlers.onSuccess(result);
  } catch (error) {
    if (!handlers.isCurrent()) return;
    handlers.onError(error);
  } finally {
    if (handlers.isCurrent()) handlers.onFinally();
  }
}
