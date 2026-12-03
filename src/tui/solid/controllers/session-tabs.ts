import { createEffect, createSignal, type Accessor, type Setter } from "solid-js";
import type { RouteContextValue } from "../context/route.js";
import type { SessionContextValue } from "../context/session.js";
import type { SessionStore } from "../../../core/session/db.js";
import type { SessionMessage } from "../../../core/session/model.js";
import {
  closeSessionTab as closeTabModel,
  cycleSessionTab as cycleTabModel,
  moveSessionTab as moveTabModel,
  moveSessionTabHistory,
  openSessionTab,
  recordClosedSessionTab,
  recordSessionTabHistory,
  reopenSessionTab as reopenTabModel,
  type ClosedSessionTab,
  type SessionTab,
  type SessionTabHistory,
} from "../../controllers/session-tabs-model.js";

export interface SessionTabItem {
  id: string;
  title: string;
}

export interface SessionTabControllerOptions {
  store: SessionStore;
  directory: string;
  initialSessionId?: string;
  session: SessionContextValue;
  route: RouteContextValue;
  busy: Accessor<boolean>;
  cancelRun(): void;
  clearQueuedPrompts(): void;
  setAttachments: Setter<string[]>;
  setScrollOffset: Setter<number>;
  setMessages: Setter<SessionMessage[]>;
  setInput: Setter<string>;
  setError: Setter<string | undefined>;
  agentName: Accessor<string>;
  model: Accessor<string | undefined>;
}

/** Owns the persisted open/closed tab list and all tab lifecycle transitions. */
export function createSessionTabController(options: SessionTabControllerOptions) {
  const persisted = options.store.getSessionTabs(options.directory);
  const validSession = (id: string) => options.store.getSession(id)?.directory === options.directory;
  const restoredOpenIds = [...new Set(persisted.openIds.filter(validSession))];
  const initialOpenIds = options.initialSessionId && validSession(options.initialSessionId)
    ? (restoredOpenIds.includes(options.initialSessionId) ? restoredOpenIds : [...restoredOpenIds, options.initialSessionId])
    : restoredOpenIds;
  const [openSessionIds, setOpenSessionIds] = createSignal<string[]>(initialOpenIds);
  const [closedSessionIds, setClosedSessionIds] = createSignal<string[]>(
    [...new Set(persisted.closedIds.filter((id) => validSession(id) && !initialOpenIds.includes(id)))],
  );
  let closedTabs: ClosedSessionTab[] = [];
  let history: SessionTabHistory = { entries: [], index: -1 };

  const modelTabs = (ids: readonly string[]): SessionTab[] => ids.map((id) => ({
    sessionID: id,
    title: options.session.sessions.find((item) => item.id === id)?.title,
  }));
  const initialActive = options.session.activeSession?.id ?? (options.initialSessionId && validSession(options.initialSessionId) ? options.initialSessionId : undefined);
  if (initialActive) history = recordSessionTabHistory(history, initialActive);

  createEffect(() => {
    options.store.saveSessionTabs(options.directory, {
      openIds: openSessionIds(),
      closedIds: closedSessionIds(),
    });
  });

  const clearPendingRunState = () => {
    if (options.busy()) options.cancelRun();
    else options.clearQueuedPrompts();
  };

  const switchSession = (id: string) => {
    if (!validSession(id)) return;
    history = recordSessionTabHistory(history, id);
    if (id === options.session.activeSession?.id) {
      setOpenSessionIds((ids) => openSessionTab(modelTabs(ids), { sessionID: id, title: options.session.sessions.find((item) => item.id === id)?.title }).map((tab) => tab.sessionID));
      options.route.navigate({ type: "session", sessionId: id });
      return;
    }
    clearPendingRunState();
    options.setAttachments([]);
    options.setScrollOffset(0);
    setOpenSessionIds((ids) => openSessionTab(modelTabs(ids), { sessionID: id, title: options.session.sessions.find((item) => item.id === id)?.title }).map((tab) => tab.sessionID));
    options.route.navigate({ type: "session", sessionId: id });
  };

  const createNewSession = () => {
    clearPendingRunState();
    options.setAttachments([]);
    options.setScrollOffset(0);
    const created = options.session.create({ agent: options.agentName(), model: options.model() });
    history = recordSessionTabHistory(history, created.id);
    setOpenSessionIds((ids) => openSessionTab(modelTabs(ids), { sessionID: created.id, title: created.title }).map((tab) => tab.sessionID));
    options.route.navigate({ type: "session", sessionId: created.id });
    options.setMessages([]);
    options.setInput("");
    options.setError(undefined);
  };

  const closeSessionTab = (id: string) => {
    const current = openSessionIds();
    const tabs = modelTabs(current);
    const index = tabs.findIndex((tab) => tab.sessionID === id);
    if (index < 0) return;
    const closedTab = tabs[index];
    if (closedTab) closedTabs = recordClosedSessionTab(closedTabs, closedTab, index);
    const result = closeTabModel(tabs, id);
    const next = result.tabs.map((tab) => tab.sessionID);
    setOpenSessionIds(next);
    options.setScrollOffset(0);
    setClosedSessionIds((ids) => [...ids.filter((value) => value !== id), id].slice(-25));
    if (options.session.activeSession?.id !== id) return;
    clearPendingRunState();
    options.setAttachments([]);
    const previous = moveSessionTabHistory(
      recordSessionTabHistory(history, id),
      result.tabs,
      id,
      -1,
    );
    history = previous.history;
    const fallback = previous.sessionID ?? result.next;
    if (fallback) {
      options.session.select(fallback);
      options.route.navigate({ type: "session", sessionId: fallback });
      options.setMessages([...options.session.messages]);
    } else {
      options.route.navigate({ type: "home" });
      options.setMessages([]);
    }
  };

  const cycleSessionTab = (direction: number) => {
    const next = cycleTabModel(
      modelTabs(openSessionIds()),
      options.session.activeSession?.id,
      direction < 0 ? -1 : 1,
    );
    if (next) switchSession(next.sessionID);
  };

  const reopenSessionTab = () => {
    const current = modelTabs(openSessionIds());
    closedTabs = closedTabs.filter((entry) => {
      const stored = options.store.getSession(entry.tab.sessionID);
      return stored?.directory === options.directory;
    });
    const restored = reopenTabModel(closedTabs, current);
    if (restored.tabs && restored.sessionID) {
      closedTabs = [...restored.stack];
      setClosedSessionIds((ids) => ids.filter((id) => id !== restored.sessionID));
      setOpenSessionIds(restored.tabs.map((tab) => tab.sessionID));
      switchSession(restored.sessionID);
      return;
    }
    const closed = closedSessionIds();
    for (let index = closed.length - 1; index >= 0; index--) {
      const id = closed[index];
      if (!id) continue;
      const stored = options.store.getSession(id);
      if (!stored || stored.directory !== options.directory) continue;
      setClosedSessionIds(closed.slice(0, index));
      switchSession(id);
      return;
    }
    setClosedSessionIds([]);
  };

  const moveTab = (id: string, index: number) => {
    setOpenSessionIds((ids) => moveTabModel(modelTabs(ids), id, index).map((tab) => tab.sessionID));
  };

  const navigateHistory = (direction: 1 | -1) => {
    const result = moveSessionTabHistory(history, modelTabs(openSessionIds()), options.session.activeSession?.id, direction);
    history = result.history;
    if (result.sessionID) switchSession(result.sessionID);
  };

  const openTabs = (): SessionTabItem[] => openSessionIds().flatMap((id) => {
    const item = options.session.sessions.find((entry) => entry.id === id);
    return item ? [{ id: item.id, title: item.title }] : [];
  });

  return {
    openSessionIds,
    setOpenSessionIds,
    closedSessionIds,
    setClosedSessionIds,
    openTabs,
    switchSession,
    createNewSession,
    closeSessionTab,
    cycleSessionTab,
    moveSessionTab: moveTab,
    navigateHistory,
    reopenSessionTab,
  };
}
