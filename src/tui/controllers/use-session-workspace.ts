import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { SessionStore } from "../../core/session/db.js";
import type { SessionMessage, TodoItem } from "../../core/session/model.js";
import type { TabState } from "../tab-state.js";

export interface SessionWorkspaceController {
  refreshSession: (id: string | undefined) => void;
  bindSession: (id: string, title?: string) => void;
  loadTab: (tab: TabState) => void;
}

interface SessionWorkspaceOptions {
  store: SessionStore;
  activeRef: MutableRefObject<number>;
  sessionIdRef: MutableRefObject<string | undefined>;
  setTabs: Dispatch<SetStateAction<TabState[]>>;
  setMessages: Dispatch<SetStateAction<SessionMessage[]>>;
  setTodos: Dispatch<SetStateAction<TodoItem[]>>;
  setScrollOffset: Dispatch<SetStateAction<number>>;
  setErrorText: Dispatch<SetStateAction<string | undefined>>;
  setModelValue: (model: string) => void;
  setAgentValue: (agent: string) => void;
}

/** Keeps session persistence reads and workspace hydration out of AppContent. */
export function useSessionWorkspace(options: SessionWorkspaceOptions): SessionWorkspaceController {
  const {
    store,
    activeRef,
    sessionIdRef,
    setTabs,
    setMessages,
    setTodos,
    setScrollOffset,
    setErrorText,
    setModelValue,
    setAgentValue,
  } = options;

  const refreshSession = (id: string | undefined) => {
    if (!id) return;
    const stored = store.getSession(id);
    setMessages(store.listMessages(id));
    if (stored) {
      setTodos(stored.todo ?? []);
      setTabs((previous) =>
        previous.map((tab, index) =>
          index === activeRef.current && tab.sessionId === id ? { ...tab, title: stored.title } : tab,
        ),
      );
    }
  };

  const bindSession = (id: string, title?: string) => {
    sessionIdRef.current = id;
    setTabs((previous) =>
      previous.map((tab, index) =>
        index === activeRef.current ? { ...tab, sessionId: id, title: title ?? tab.title } : tab,
      ),
    );
  };

  const loadTab = (tab: TabState) => {
    sessionIdRef.current = tab.sessionId;
    if (!tab.sessionId) {
      setMessages([]);
      setTodos([]);
      setScrollOffset(0);
      setErrorText(undefined);
      return;
    }

    const session = store.getSession(tab.sessionId);
    setMessages(store.listMessages(tab.sessionId));
    setTodos(session?.todo ?? []);
    setScrollOffset(0);
    setErrorText(undefined);
    if (session?.model) setModelValue(session.model);
    if (session?.agent) setAgentValue(session.agent);
  };

  return { refreshSession, bindSession, loadTab };
}
