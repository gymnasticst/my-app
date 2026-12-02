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
}

/** Framework-neutral FIFO for permission prompts awaiting user decisions. */
export function createPermissionQueue(): PermissionQueue {
  const pending: PendingPermission[] = [];

  return {
    get size() {
      return pending.length;
    },
    enqueue(request) {
      return new Promise((resolve) => pending.push({ request, resolve }));
    },
    peek() {
      return pending[0]?.request;
    },
    answer(answer) {
      const entry = pending.shift();
      entry?.resolve(answer);
      return pending[0]?.request;
    },
    denyAll() {
      const entries = pending.splice(0);
      for (const entry of entries) entry.resolve("deny");
      return entries.length;
    },
  };
}
