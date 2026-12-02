import type { Setter } from "solid-js";
import type { AgentContextValue } from "../context/agent.js";
import type { PermissionContextValue } from "../context/permission.js";
import type { SessionMessage } from "../../../core/session/model.js";
import type { QueuedPrompt } from "./types.js";

export interface TuiRunControlOptions {
  agent: AgentContextValue;
  permission: PermissionContextValue;
  queuedPrompts: () => QueuedPrompt[];
  setQueuedPrompts: Setter<QueuedPrompt[]>;
  setMessages: Setter<SessionMessage[]>;
  setBusy: Setter<boolean>;
  setActivity: Setter<string>;
}

/** Owns cancellation and removal of queued prompt projections as one run-control operation. */
export function createTuiRunControls(options: TuiRunControlOptions) {
  const clearQueuedPrompts = () => {
    const ids = new Set(options.queuedPrompts().map((item) => item.id));
    options.setQueuedPrompts([]);
    if (ids.size) options.setMessages((current) => current.filter((message) => !ids.has(message.id)));
  };

  const cancelRun = () => {
    options.agent.cancel();
    options.permission.denyAll();
    options.setBusy(false);
    options.setActivity("");
    clearQueuedPrompts();
  };

  return { clearQueuedPrompts, cancelRun };
}
