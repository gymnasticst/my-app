import { createEffect, onCleanup, untrack, type Accessor, type Setter } from "solid-js";
import type { GoalState, SessionMessage, TodoItem } from "../../../core/session/model.js";
import type { UpdateCheckResult } from "../../../util/update-check.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { RouteContextValue } from "../context/route.js";
import type { SessionContextValue } from "../context/session.js";

export interface TuiSessionLifecycleOptions {
  updateCheck?: Promise<UpdateCheckResult | undefined>;
  dialogs: DialogContextValue;
  route: RouteContextValue;
  session: SessionContextValue;
  openSessionIds: Accessor<string[]>;
  setOpenSessionIds: Setter<string[]>;
  initialModel?: string;
  initialAgent: string;
  setMessages: Setter<SessionMessage[]>;
  setTodos: Setter<TodoItem[]>;
  getGoal(sessionId: string): GoalState | undefined;
  setGoal: Setter<GoalState | undefined>;
  setModel: Setter<string | undefined>;
  setAgentName: Setter<string>;
  setNotice: Setter<string | undefined>;
}

/**
 * Owns synchronization between route state, the active persisted session and
 * the session-scoped view state. This keeps lifecycle effects out of the app
 * composition root while leaving session/runtime ownership in their providers.
 */
export function registerTuiSessionLifecycle(options: TuiSessionLifecycleOptions): void {
  createEffect(() => {
    let cancelled = false;
    void options.updateCheck?.then((result) => {
      if (cancelled || !result?.updateAvailable) return;
      const state = {
        kind: "updateAvailable" as const,
        query: "",
        index: 0,
        category: result.currentVersion + " → " + result.latestVersion,
      };
      const items = [
        { value: "update", label: "Update now", hint: "Install " + result.latestVersion },
        { value: "later", label: "Later", hint: "Keep using " + result.currentVersion },
      ];
      if (options.dialogs.dialog) options.dialogs.push(state, items);
      else options.dialogs.open(state, items);
    });
    onCleanup(() => {
      cancelled = true;
    });
  });

  createEffect(() => {
    const active = options.session.activeSession;
    options.setMessages(active ? [...options.session.messages] : []);
  });

  createEffect(() => {
    const current = options.route.data;
    if (current.type === "session" && options.session.activeSession?.id !== current.sessionId) {
      options.session.select(current.sessionId);
    }
  });

  createEffect(() => {
    const active = options.session.activeSession;
    if (!active) {
      options.setTodos([]);
      options.setGoal(undefined);
      options.setModel(options.initialModel);
      options.setAgentName(options.initialAgent);
      return;
    }
    options.setTodos(active.todo ?? []);
    options.setGoal(options.getGoal(active.id));
    if (!untrack(options.openSessionIds).includes(active.id)) {
      options.setOpenSessionIds((ids) => [...ids, active.id].slice(-10));
    }
    if (active.model) options.setModel(active.model);
    if (active.agent) options.setAgentName(active.agent);
  });
}
