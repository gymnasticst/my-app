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
type DialogEntry = { state: DialogState; items: DialogItem[] };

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
  const [entries, setEntries] = useState<DialogEntry[]>([]);
  const top = entries.at(-1);
  const dialog = top?.state;
  const dialogItems = top?.items ?? [];
  const stack = useMemo(() => entries.map((entry) => entry.state), [entries]);

  const setDialog = useCallback<DialogSetter>((next) => {
    setEntries((previous) => {
      const current = previous.at(-1);
      const resolved = typeof next === "function" ? next(current?.state) : next;
      if (!resolved) return previous.slice(0, -1);
      const entry = { state: resolved, items: current?.items ?? [] };
      return previous.length ? [...previous.slice(0, -1), entry] : [entry];
    });
  }, []);

  const setDialogItems = useCallback<ItemsSetter>((next) => {
    setEntries((previous) => {
      const current = previous.at(-1);
      if (!current) return previous;
      const items = typeof next === "function" ? next(current.items) : next;
      return [...previous.slice(0, -1), { ...current, items }];
    });
  }, []);

  const open = useCallback((state: DialogState, items: DialogItem[] = []) => {
    setEntries([{ state, items }]);
  }, []);
  const push = useCallback((state: DialogState, items: DialogItem[] = []) => {
    setEntries((previous) => [...previous, { state, items }]);
  }, []);
  const pop = useCallback(() => setEntries((previous) => previous.slice(0, -1)), []);
  const close = useCallback(() => setEntries([]), []);

  const value = useMemo(
    () => ({ dialog, setDialog, dialogItems, setDialogItems, stack, open, push, pop, close }),
    [dialog, setDialog, dialogItems, setDialogItems, stack, open, push, pop, close],
  );
  return <DialogContext.Provider value={value}>{props.children}</DialogContext.Provider>;
}

export function useDialog() {
  const value = useContext(DialogContext);
  if (!value) throw new Error("useDialog must be used inside DialogProvider");
  return value;
}
