/** @jsxImportSource @opentui/solid */
import { createContext, useContext, onCleanup, type JSX, type ParentProps } from "solid-js";
import { createComponent } from "@opentui/solid";
import { createSignal } from "solid-js";
import {
  createDialogStore,
  type DialogItem,
  type DialogSnapshot,
  type DialogState,
  type DialogStateUpdate,
  type DialogItemsUpdate,
  type DialogStore,
} from "../../controllers/dialog-store.js";

export interface DialogContextValue {
  readonly dialog: DialogState | undefined;
  readonly dialogItems: DialogItem[];
  readonly stack: readonly DialogState[];
  setDialog(next: DialogStateUpdate): void;
  setDialogItems(next: DialogItemsUpdate): void;
  open(state: DialogState, items?: DialogItem[]): void;
  push(state: DialogState, items?: DialogItem[]): void;
  pop(): void;
  close(): void;
}

const DialogContext = createContext<DialogContextValue>();

/** SolidJS adapter over the framework-neutral dialog stack. */
export function DialogProvider(props: ParentProps) {
  const store: DialogStore = createDialogStore();
  const [snapshot, setSnapshot] = createSignal<DialogSnapshot>(store.getSnapshot());
  const unsubscribe = store.subscribe(() => setSnapshot(store.getSnapshot()));
  onCleanup(unsubscribe);

  const value: DialogContextValue = {
    get dialog() {
      return snapshot().dialog;
    },
    get dialogItems() {
      return snapshot().dialogItems;
    },
    get stack() {
      return snapshot().stack;
    },
    setDialog: store.setDialog,
    setDialogItems: store.setDialogItems,
    open: store.open,
    push: store.push,
    pop: store.pop,
    close: store.close,
  };

  return createComponent(DialogContext.Provider, { value, get children() { return props.children; } }) as unknown as JSX.Element;
}

export function useDialog(): DialogContextValue {
  const value = useContext(DialogContext);
  if (!value) throw new Error("useDialog must be used inside DialogProvider");
  return value;
}
