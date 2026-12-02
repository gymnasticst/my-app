/** @jsxImportSource @opentui/solid */
import { createContext, createSignal, onCleanup, useContext, type JSX, type ParentProps } from "solid-js";
import { createComponent } from "@opentui/solid";
import type { SessionStore } from "../../../core/session/db.js";
import type { Session } from "../../../core/session/model.js";
import {
  createSessionController,
  type SessionController,
  type SessionControllerSnapshot,
} from "../../controllers/session-controller.js";

export interface SessionContextValue extends SessionControllerSnapshot {
  refresh(): void;
  select(sessionId: string): boolean;
  create(input?: { title?: string; agent?: string; model?: string }): Session;
  rename(sessionId: string, title: string): boolean;
  delete(sessionId: string): boolean;
}

const SessionContext = createContext<SessionContextValue>();

/** Solid adapter over the existing CodeAgent SQLite-backed session controller. */
export function SessionProvider(
  props: ParentProps<{
    store: SessionStore;
    directory: string;
    initialSessionId?: string;
  }>,
) {
  const controller: SessionController = createSessionController(
    props.store,
    props.directory,
    props.initialSessionId,
  );
  const [snapshot, setSnapshot] = createSignal<SessionControllerSnapshot>(controller.getSnapshot());
  const unsubscribe = controller.subscribe(() => setSnapshot(controller.getSnapshot()));
  onCleanup(unsubscribe);

  const value: SessionContextValue = {
    get sessions() {
      return snapshot().sessions;
    },
    get activeSession() {
      return snapshot().activeSession;
    },
    get messages() {
      return snapshot().messages;
    },
    refresh: controller.refresh,
    select: controller.select,
    create: controller.create,
    rename: controller.rename,
    delete: controller.delete,
  };

  return createComponent(SessionContext.Provider, { value, get children() { return props.children; } }) as unknown as JSX.Element;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}
