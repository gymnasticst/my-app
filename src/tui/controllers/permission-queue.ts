import type { PermissionAnswer, PermissionRequest } from "../../core/permission/engine.js";

interface PendingPermission {
  request: PermissionRequest;
  resolve: (answer: PermissionAnswer) => void;
}

export interface PermissionQueue {
  readonly size: number;
  enqueue(request: PermissionRequest): Promise<PermissionAnswer>;
  peek(): PermissionRequest | undefined;
  answer(answer: PermissionAnswer): PermissionRequest | undefined;
  denyAll(): number;
  subscribe(listener: () => void): () => void;
}

/** Framework-neutral FIFO for permission prompts awaiting user decisions. */
export function createPermissionQueue(): PermissionQueue {
  const pending: PendingPermission[] = [];
  const listeners = new Set<() => void>();
  const publish = () => {
    for (const listener of [...listeners]) listener();
  };

  return {
    get size() {
      return pending.length;
    },
    enqueue(request) {
      const answer = new Promise<PermissionAnswer>((resolve) => pending.push({ request, resolve }));
      publish();
      return answer;
    },
    peek() {
      return pending[0]?.request;
    },
    answer(answer) {
      const entry = pending.shift();
      entry?.resolve(answer);
      publish();
      return pending[0]?.request;
    },
    denyAll() {
      const entries = pending.splice(0);
      for (const entry of entries) entry.resolve("deny");
      if (entries.length) publish();
      return entries.length;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
