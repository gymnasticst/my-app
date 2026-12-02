import { createEffect, createSignal, type Accessor, type Setter } from "solid-js";
import type { SessionMessage } from "../../../core/session/model.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { ViewLine } from "../../viewport.js";
import {
  messageHasToolOutputMatch,
  nextFindMatchIndex,
  scrollOffsetForMessage,
  searchableMessageText,
} from "./session-find.js";

export interface SessionFindControllerOptions {
  routeIsSession: Accessor<boolean>;
  activeSessionId: Accessor<string | undefined>;
  messages: Accessor<SessionMessage[]>;
  transcript: Accessor<readonly ViewLine[]>;
  contentHeight: Accessor<number>;
  todoCount: Accessor<number>;
  dialogs: Pick<DialogContextValue, "open">;
  setScrollOffset: Setter<number>;
  setExpanded: Setter<boolean>;
  setError: Setter<string | undefined>;
  setNotice: Setter<string | undefined>;
}

/** Owns the active-session search query, result lifecycle, navigation and transcript reveal. */
export function createSessionFindController(options: SessionFindControllerOptions) {
  const [matches, setMatches] = createSignal<{ query: string; index: number }>();
  const findQuery = () => matches()?.query ?? "";

  createEffect(() => {
    options.activeSessionId();
    setMatches(undefined);
  });

  const openFindDialog = () => {
    setMatches(undefined);
    if (!options.routeIsSession()) {
      options.setError("Message search is available inside a session.");
      return;
    }
    const items = options.messages().flatMap((message) => {
      const content = searchableMessageText(message);
      if (!content) return [];
      return [{
        value: message.id,
        label: content.replace(/\\s+/g, " "),
        hint: message.role + " · " + new Date(message.createdAt).toLocaleTimeString(),
      }];
    });
    options.dialogs.open({ kind: "sessionFind", query: "", index: 0 }, items);
  };

  const scrollToMessage = (messageId: string, query: string, index: number, total: number) => {
    const message = options.messages().find((item) => item.id === messageId);
    if (message && messageHasToolOutputMatch(message, query)) options.setExpanded(true);

    const taskCount = options.todoCount();
    const todoHeight = taskCount ? Math.min(taskCount, 4) + 1 : 0;
    const viewportHeight = Math.max(1, options.contentHeight() - 6 - (taskCount ? 3 : 2) - todoHeight);
    const offset = scrollOffsetForMessage(options.transcript(), messageId, viewportHeight);
    if (offset === undefined) {
      options.setError("A matching message is no longer in the current transcript.");
      return false;
    }
    options.setScrollOffset(offset);
    options.setError(undefined);
    options.setNotice(total > 1 ? "Match " + (index + 1) + "/" + total : "Moved to matching message.");
    return true;
  };

  const selectFindResult = (messageId: string, query: string) => {
    const normalized = query.trim().toLocaleLowerCase();
    const messageIds = normalized
      ? options.messages()
          .filter((message) => searchableMessageText(message).toLocaleLowerCase().includes(normalized))
          .map((message) => message.id)
      : [];
    const index = messageIds.indexOf(messageId);
    if (!scrollToMessage(messageId, normalized, Math.max(0, index), messageIds.length)) return;
    setMatches(index >= 0 ? { query: normalized, index } : undefined);
  };

  const navigateFindResult = (direction: number) => {
    const current = matches();
    if (!current) {
      openFindDialog();
      return;
    }
    const messageIds = options.messages()
      .filter((message) => searchableMessageText(message).toLocaleLowerCase().includes(current.query))
      .map((message) => message.id);
    const index = nextFindMatchIndex(current.index, messageIds.length, direction);
    if (index === undefined) {
      setMatches(undefined);
      openFindDialog();
      return;
    }
    const messageId = messageIds[index];
    if (!messageId) {
      setMatches(undefined);
      openFindDialog();
      return;
    }
    if (scrollToMessage(messageId, current.query, index, messageIds.length)) {
      setMatches({ ...current, index });
    } else {
      setMatches(undefined);
    }
  };

  return { findQuery, openFindDialog, selectFindResult, navigateFindResult };
}
