import type { PermissionAnswer, PermissionRequest } from "../../core/permission/engine.js";
import { newId } from "../../util/ids.js";

export type PermissionDecision = "once" | "always" | "reject";

export interface PermissionRequestInfo {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  save?: string[];
  metadata?: Record<string, unknown>;
  message?: string;
  source?: { type: "tool"; messageID: string; id: string };
}

interface PendingPermission {
  request: PermissionRequestInfo;
  resolve: (answer: PermissionAnswer) => void;
}

export class PermissionBroker {
  private readonly pending = new Map<string, PendingPermission>();

  constructor(private readonly emit: (type: string, data: Record<string, unknown>) => void) {}

  create(request: Omit<PermissionRequestInfo, "id"> & { id?: string }): {
    request: PermissionRequestInfo;
    result: Promise<PermissionAnswer>;
  } {
    const id = request.id ?? newId("perm");
    if (this.pending.has(id)) throw new Error("Permission request ID already exists");
    let resolve!: (answer: PermissionAnswer) => void;
    const result = new Promise<PermissionAnswer>((done) => {
      resolve = done;
    });
    const value: PermissionRequestInfo = { ...request, id };
    this.pending.set(id, { request: value, resolve });
    this.emit("permission.asked", value as unknown as Record<string, unknown>);
    return { request: value, result };
  }

  ask(request: PermissionRequest): Promise<PermissionAnswer> {
    const sessionID = request.sessionId;
    if (!sessionID) return Promise.resolve("deny");
    const pending = this.create({
      sessionID,
      action: request.action,
      resources: [request.resource],
      save: [request.resource],
      metadata: {
        title: request.title,
        ...(request.details ? { details: request.details } : {}),
      },
      message: request.title,
    });
    return pending.result;
  }

  list(sessionID: string): PermissionRequestInfo[] {
    return [...this.pending.values()]
      .filter((item) => item.request.sessionID === sessionID)
      .map((item) => item.request);
  }

  get(sessionID: string, requestID: string): PermissionRequestInfo | undefined {
    const item = this.pending.get(requestID);
    return item?.request.sessionID === sessionID ? item.request : undefined;
  }

  reply(sessionID: string, requestID: string, decision: PermissionDecision): boolean {
    const item = this.pending.get(requestID);
    if (!item || item.request.sessionID !== sessionID) return false;
    this.pending.delete(requestID);
    const answer: PermissionAnswer = decision === "reject" ? "deny" : decision === "always" ? "always" : "allow";
    item.resolve(answer);
    this.emit("permission.replied", {
      sessionID,
      requestID,
      reply: decision,
    });
    return true;
  }

  cancelSession(sessionID: string): void {
    for (const [id, item] of this.pending) {
      if (item.request.sessionID !== sessionID) continue;
      this.pending.delete(id);
      item.resolve("deny");
      this.emit("permission.replied", { sessionID, requestID: id, reply: "reject" });
    }
  }

  close(): void {
    for (const [id, item] of this.pending) {
      this.pending.delete(id);
      item.resolve("deny");
      this.emit("permission.replied", {
        sessionID: item.request.sessionID,
        requestID: id,
        reply: "reject",
      });
    }
  }
}
