export interface AgentRunToken {
  readonly controller: AbortController;
  readonly isCurrent: () => boolean;
}

export interface AgentRunControl {
  begin(): AgentRunToken;
  cancel(): void;
  finish(token: AgentRunToken): boolean;
  abort(): void;
}

/** Owns run identity and cancellation independently from the TUI component. */
export function createAgentRunControl(): AgentRunControl {
  let sequence = 0;
  let active: AbortController | undefined;

  return {
    begin() {
      const controller = new AbortController();
      active = controller;
      const tokenSequence = ++sequence;
      return {
        controller,
        isCurrent: () => tokenSequence === sequence && active === controller,
      };
    },
    cancel() {
      sequence += 1;
      active?.abort();
      active = undefined;
    },
    finish(token) {
      if (!token.isCurrent()) return false;
      active = undefined;
      return true;
    },
    abort() {
      active?.abort();
      active = undefined;
      sequence += 1;
    },
  };
}
