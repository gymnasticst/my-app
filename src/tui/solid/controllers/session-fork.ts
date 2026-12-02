import type { Session } from "../../../core/session/model.js";
import type { SessionStore } from "../../../core/session/db.js";
import { newId } from "../../../util/ids.js";

export interface SessionForkResult {
  session: Session;
  copiedMessages: number;
}

/** Create a child session containing the source transcript through the selected message. */
export function forkSessionAtMessage(
  store: SessionStore,
  sourceSessionId: string,
  messageId: string,
): SessionForkResult {
  const source = store.requireSession(sourceSessionId);
  const messages = store.listMessages(sourceSessionId);
  const boundary = messages.findIndex((message) => message.id === messageId);
  if (boundary < 0) throw new Error("The selected message is not part of this session.");

  const baseTitle = source.title === "New session" ? "Fork of " + source.id.slice(-8) : source.title;
  const fork = store.createSession({
    directory: source.directory,
    title: baseTitle + " (fork)",
    agent: source.agent,
    model: source.model,
    parentId: source.id,
  });

  try {
    if (source.summary || source.todo) {
      store.updateSession(fork.id, { summary: source.summary, todo: source.todo });
    }
    const prefix = messages.slice(0, boundary + 1);
    for (const message of prefix) {
      store.appendMessage({ ...message, id: newId("msg"), sessionId: fork.id });
    }
    return { session: store.requireSession(fork.id), copiedMessages: prefix.length };
  } catch (error) {
    store.deleteSession(fork.id);
    throw error;
  }
}
