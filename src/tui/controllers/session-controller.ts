import type { SessionStore } from "../../core/session/db.js";
import type { Session, SessionMessage } from "../../core/session/model.js";

export interface SessionControllerSnapshot {
  readonly sessions: readonly Session[];
  readonly activeSession: Session | undefined;
  readonly messages: readonly SessionMessage[];
}

/** Framework-neutral session state backed by CodeAgent's existing SQLite store. */
export interface SessionController {
  getSnapshot(): SessionControllerSnapshot;
  subscribe(listener: () => void): () => void;
  refresh(): void;
  select(sessionId: string): boolean;
  create(input?: { title?: string; agent?: string; model?: string }): Session;
}

export function createSessionController(
  store: SessionStore,
  directory: string,
  initialSessionId?: string,
): SessionController {
  let sessions = store.listSessions({ directory, limit: 100 });
  let activeSession = initialSessionId
    ? sessions.find((session) => session.id === initialSessionId) ?? store.getSession(initialSessionId)
    : sessions[0];
  if (activeSession && activeSession.directory !== directory) activeSession = undefined;
  let messages = activeSession ? store.listMessages(activeSession.id) : [];
  const listeners = new Set<() => void>();

  const snapshot = (): SessionControllerSnapshot => ({
    sessions: [...sessions],
    activeSession,
    messages: [...messages],
  });
  const publish = () => {
    for (const listener of [...listeners]) listener();
  };

  return {
    getSnapshot: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh() {
      sessions = store.listSessions({ directory, limit: 100 });
      if (activeSession) {
        activeSession = sessions.find((session) => session.id === activeSession?.id);
      }
      if (!activeSession) messages = [];
      else messages = store.listMessages(activeSession.id);
      publish();
    },
    select(sessionId) {
      const selected = sessions.find((session) => session.id === sessionId)
        ?? store.getSession(sessionId);
      if (!selected || selected.directory !== directory) return false;
      if (activeSession?.id === selected.id) {
        messages = store.listMessages(selected.id);
        publish();
        return true;
      }
      activeSession = selected;
      messages = store.listMessages(selected.id);
      publish();
      return true;
    },
    create(input = {}) {
      const created = store.createSession({ directory, ...input });
      sessions = [created, ...sessions.filter((session) => session.id !== created.id)];
      activeSession = created;
      messages = [];
      publish();
      return created;
    },
  };
}
