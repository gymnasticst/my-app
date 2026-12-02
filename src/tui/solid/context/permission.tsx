/** @jsxImportSource @opentui/solid */
import { createContext, createSignal, onCleanup, useContext, type JSX, type ParentProps } from "solid-js";
import { createComponent } from "@opentui/solid";
import type { PermissionAnswer, PermissionRequest } from "../../../core/permission/engine.js";
import type { PermissionQueue } from "../../controllers/permission-queue.js";

export interface PermissionContextValue {
  readonly pending: PermissionRequest | undefined;
  answer(answer: PermissionAnswer): PermissionRequest | undefined;
  denyAll(): number;
}

const PermissionContext = createContext<PermissionContextValue>();

/** Solid adapter over the same FIFO permission queue used by AgentRuntime. */
export function PermissionProvider(props: ParentProps<{ queue: PermissionQueue }>) {
  const [pending, setPending] = createSignal<PermissionRequest | undefined>(props.queue.peek());
  const unsubscribe = props.queue.subscribe(() => setPending(props.queue.peek()));
  onCleanup(() => {
    unsubscribe();
    props.queue.denyAll();
  });

  const value: PermissionContextValue = {
    get pending() {
      return pending();
    },
    answer: props.queue.answer,
    denyAll: props.queue.denyAll,
  };

  return createComponent(PermissionContext.Provider, { value, get children() { return props.children; } }) as unknown as JSX.Element;
}

export function usePermission(): PermissionContextValue {
  const value = useContext(PermissionContext);
  if (!value) throw new Error("usePermission must be used inside PermissionProvider");
  return value;
}
