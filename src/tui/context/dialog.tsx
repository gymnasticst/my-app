/** @jsxImportSource @opentui/react */
import React, { createContext, useCallback, useContext, useMemo, useState } from "react";

export type DialogKind =
  | "palette" | "sessions" | "sessionActions" | "sessionRename" | "sessionDeleteConfirm"
  | "models" | "theme" | "agents" | "settings" | "keybindEdit" | "mcp" | "mcpAddName"
  | "mcpAddCommand" | "mcpAddRemoteName" | "mcpAddRemoteUrl" | "providers" | "providerAuth"
  | "status" | "usage" | "timeline" | "timelineActions" | "worktrees" | "diffs" | "diffView" | "help";

export interface DialogState {
  kind: DialogKind;
  query: string;
  index: number;
  category?: string;
}

export interface DialogItem {
  value: string;
  label: string;
  hint?: string;
}

type DialogSetter = React.Dispatch<React.SetStateAction<DialogState | undefined>>;
type ItemsSetter = React.Dispatch<React.SetStateAction<DialogItem[]>>;

type DialogContextValue = {
  dialog: DialogState | undefined;
  setDialog: DialogSetter;
  dialogItems: DialogItem[];
  setDialogItems: ItemsSetter;
  stack: readonly DialogState[];
  open: (state: DialogState, items?: DialogItem[]) => void;
  push: (state: DialogState, items?: DialogItem[]) => void;
  pop: () => void;
  close: () => void;
};

const DialogContext = createContext<DialogContextValue | undefined>(undefined);

/** Shared dialog state and stack, independent of the screen currently being rendered. */
export function DialogProvider(props: { children: React.ReactNode }) {
  const [stack, setStack] = useState<DialogState[]>([]);
  const [dialogItems, setDialogItems] = useState<DialogItem[]>([]);
  const dialog = stack.at(-1);
  const setDialog = useCallback<DialogSetter>((next) => {
    setStack((previous) => {
      const current = previous.at(-1);
      const resolved = typeof next === "function" ? next(current) : next;
      if (!resolved) return previous.slice(0, -1);
      return previous.length ? [...previous.slice(0, -1), resolved] : [resolved];
    });
  }, []);
  const open = useCallback((state: DialogState, items: DialogItem[] = []) => {
    setStack([state]);
    setDialogItems(items);
  }, []);
  const push = useCallback((state: DialogState, items: DialogItem[] = []) => {
    setStack((previous) => [...previous, state]);
    setDialogItems(items);
  }, []);
  const pop = useCallback(() => setStack((previous) => previous.slice(0, -1)), []);
  const close = useCallback(() => setStack([]), []);
  const value = useMemo(
    () => ({ dialog, setDialog, dialogItems, setDialogItems, stack, open, push, pop, close }),
    [dialog, setDialog, dialogItems, stack, open, push, pop, close],
  );
  return <DialogContext.Provider value={value}>{props.children}</DialogContext.Provider>;
}

export function useDialog() {
  const value = useContext(DialogContext);
  if (!value) throw new Error("useDialog must be used inside DialogProvider");
  return value;
}
