/** @jsxImportSource @opentui/react */
import React, { createContext, useContext, useMemo, useState, useSyncExternalStore } from "react";
import {
  createDialogStore,
  type DialogItem,
  type DialogItemsUpdate,
  type DialogState,
  type DialogStateUpdate,
  type DialogStore,
} from "../controllers/dialog-store.js";

export type { DialogKind, DialogState, DialogItem } from "../controllers/dialog-store.js";

type DialogContextValue = {
  dialog: DialogState | undefined;
  setDialog: (next: DialogStateUpdate) => void;
  dialogItems: DialogItem[];
  setDialogItems: (next: DialogItemsUpdate) => void;
  stack: readonly DialogState[];
  open: (state: DialogState, items?: DialogItem[]) => void;
  push: (state: DialogState, items?: DialogItem[]) => void;
  pop: () => void;
  close: () => void;
};

const DialogContext = createContext<DialogContextValue | undefined>(undefined);

/** React adapter over a framework-neutral dialog stack. */
export function DialogProvider(props: { children: React.ReactNode }) {
  const [store] = useState<DialogStore>(() => createDialogStore());
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const value = useMemo<DialogContextValue>(() => ({
    ...snapshot,
    setDialog: store.setDialog,
    setDialogItems: store.setDialogItems,
    open: store.open,
    push: store.push,
    pop: store.pop,
    close: store.close,
  }), [snapshot, store]);
  return <DialogContext.Provider value={value}>{props.children}</DialogContext.Provider>;
}

export function useDialog(): DialogContextValue {
  const value = useContext(DialogContext);
  if (!value) throw new Error("useDialog must be used inside DialogProvider");
  return value;
}
