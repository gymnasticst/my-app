import { createTwoFilesPatch, diffLines } from "diff";
import { relative } from "node:path";
import type { Session, SessionMessage } from "../../core/session/model.js";
import type { SnapshotStore } from "../../core/session/snapshots.js";

export interface SessionFileDiff {
  file: string;
  patch: string;
  additions: number;
  deletions: number;
  status: "added" | "deleted" | "modified";
}

export type SessionDiffFailure = {
  name: "MessageNotFoundError" | "InvalidRequestError";
  message: string;
  status: 400 | 404;
};

export type SessionDiffResult =
  | { data: SessionFileDiff[] }
  | { error: SessionDiffFailure };

interface FileState {
  before: string;
  beforeExists: boolean;
  after: string;
  afterExists: boolean;
}

export function createSessionDiff(input: {
  session: Session;
  messages: SessionMessage[];
  snapshots: SnapshotStore;
  from?: string;
  to?: string;
  context?: number;
}): SessionDiffResult {
  const userMessages = input.messages.filter((message) => message.role === "user");
  const fromMessage = input.from
    ? userMessages.find((message) => message.id === input.from)
    : userMessages.at(-1);
  if (!fromMessage) {
    return {
      error: {
        name: "MessageNotFoundError",
        message: input.from ? `Message not found: ${input.from}` : "Session has no user messages to diff",
        status: 404,
      },
    };
  }

  const toMessage = input.to
    ? userMessages.find((message) => message.id === input.to)
    : fromMessage;
  if (!toMessage) {
    return {
      error: { name: "MessageNotFoundError", message: `Message not found: ${input.to}`, status: 404 },
    };
  }

  const fromIndex = input.messages.findIndex((message) => message.id === fromMessage.id);
  const toIndex = input.messages.findIndex((message) => message.id === toMessage.id);
  if (toIndex < fromIndex) {
    return {
      error: { name: "InvalidRequestError", message: "The 'to' message must not precede the 'from' message", status: 400 },
    };
  }

  const nextUserIndex = input.messages.findIndex((message, index) => index > toIndex && message.role === "user");
  const end = nextUserIndex === -1 ? input.messages.length : nextUserIndex;
  const assistantIDs = new Set(
    input.messages.slice(fromIndex + 1, end)
      .filter((message) => message.role === "assistant")
      .map((message) => message.id),
  );
  const snapshots = input.snapshots.list(input.session.id, 5000)
    .filter((snapshot) => snapshot.messageId && assistantIDs.has(snapshot.messageId))
    .sort((a, b) => a.createdAt - b.createdAt);

  const files = new Map<string, FileState>();
  for (const snapshot of snapshots) {
    for (const entry of snapshot.files) {
      const path = relative(input.session.directory, entry.path).replace(/\\/g, "/");
      let state = files.get(path);
      if (!state) {
        const before = input.snapshots.readSnapshotFile(snapshot, "before", entry.path);
        if (entry.existed && before === undefined) {
          throw new Error(`Original snapshot data is missing for ${path}`);
        }
        state = {
          before: before ?? "",
          beforeExists: entry.existed,
          after: "",
          afterExists: false,
        };
        files.set(path, state);
      }
      const after = input.snapshots.readSnapshotFile(snapshot, "after", entry.path);
      state.after = after ?? "";
      state.afterExists = after !== undefined;
    }
  }

  const context = input.context ?? Math.max(1, ...[...files.values()].flatMap((state) => [state.before.split("\n").length, state.after.split("\n").length]));
  const data: SessionFileDiff[] = [];
  for (const [file, state] of files) {
    if (state.beforeExists === state.afterExists && state.before === state.after) continue;
    const status = !state.beforeExists && state.afterExists
      ? "added"
      : state.beforeExists && !state.afterExists
        ? "deleted"
        : "modified";
    const changes = diffLines(state.before, state.after);
    const additions = changes.reduce((total, change) => total + (change.added ? change.count ?? 0 : 0), 0);
    const deletions = changes.reduce((total, change) => total + (change.removed ? change.count ?? 0 : 0), 0);
    const patch = createTwoFilesPatch(
      `a/${file}`,
      `b/${file}`,
      state.before,
      state.after,
      "",
      "",
      { context },
    );
    data.push({ file, patch, additions, deletions, status });
  }
  return { data };
}
