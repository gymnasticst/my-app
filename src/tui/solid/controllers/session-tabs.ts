import { createEffect, createSignal, type Accessor, type Setter } from "solid-js";
import type { AgentContextValue } from "../context/agent.js";
import type { PermissionContextValue } from "../context/permission.js";
import type { RouteContextValue } from "../context/route.js";
import type { SessionContextValue } from "../context/session.js";
import type { SessionStore } from "../../../core/session/db.js";
import type { SessionMessage } from "../../../core/session/model.js";
import type { QueuedPrompt } from "./types.js";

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
  agent: AgentContextValue;
  permission: PermissionContextValue;
  busy: Accessor<boolean>;
  setBusy: Setter<boolean>;
  setActivity: Setter<string>;
  setQueuedPrompts: Setter<QueuedPrompt[]>;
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
  const initialOpenIds = options.initialSessionId
    ? (persisted.openIds.includes(options.initialSessionId)
      ? persisted.openIds
      : [...persisted.openIds, options.initialSessionId].slice(-10))
    : persisted.openIds;
  const [openSessionIds, setOpenSessionIds] = createSignal<string[]>(initialOpenIds);
  const [closedSessionIds, setClosedSessionIds] = createSignal<string[]>(
    persisted.closedIds.filter((id) => !initialOpenIds.includes(id)),
  );

  createEffect(() => {
    options.store.saveSessionTabs(options.directory, {
      openIds: openSessionIds(),
      closedIds: closedSessionIds(),
    });
  });

  const switchSession = (id: string) => {
    if (id === options.session.activeSession?.id) {
      setOpenSessionIds((ids) => ids.includes(id) ? ids : [...ids, id].slice(-10));
      options.route.navigate({ type: "session", sessionId: id });
      return;
    }
    if (options.busy()) {
      options.agent.cancel();
      options.permission.denyAll();
      options.setBusy(false);
      options.setActivity("");
    }
    options.setQueuedPrompts([]);
    options.setAttachments([]);
    options.setScrollOffset(0);
    setOpenSessionIds((ids) => ids.includes(id) ? ids : [...ids, id].slice(-10));
    options.route.navigate({ type: "session", sessionId: id });
  };

  const createNewSession = () => {
    options.setQueuedPrompts([]);
    options.setAttachments([]);
    options.setScrollOffset(0);
    if (options.busy()) {
      options.agent.cancel();
      options.permission.denyAll();
      options.setBusy(false);
      options.setActivity("");
    }
    const created = options.session.create({ agent: options.agentName(), model: options.model() });
    setOpenSessionIds((ids) => [...ids.filter((id) => id !== created.id), created.id].slice(-10));
    options.route.navigate({ type: "session", sessionId: created.id });
    options.setMessages([]);
    options.setInput("");
    options.setError(undefined);
  };

  const closeSessionTab = (id: string) => {
    const current = openSessionIds();
    const index = current.indexOf(id);
    if (index < 0) return;
    const next = current.filter((value) => value !== id);
    setOpenSessionIds(next);
    options.setScrollOffset(0);
    setClosedSessionIds((ids) => [...ids.filter((value) => value !== id), id].slice(-10));
    if (options.session.activeSession?.id !== id) return;
    options.setQueuedPrompts([]);
    options.setAttachments([]);
    if (options.busy()) {
      options.agent.cancel();
      options.permission.denyAll();
      options.setBusy(false);
      options.setActivity("");
    }
    const fallback = next[Math.min(index, next.length - 1)];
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
    const ids = openSessionIds();
    if (ids.length < 2) return;
    const current = ids.indexOf(options.session.activeSession?.id ?? "");
    const start = current < 0 ? 0 : current;
    const next = ids[(start + direction + ids.length) % ids.length];
    if (next) switchSession(next);
  };

  const reopenSessionTab = () => {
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
    reopenSessionTab,
  };
}
