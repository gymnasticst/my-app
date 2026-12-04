/** @jsxImportSource @opentui/solid */
import { createContext, useContext, type ParentProps } from "solid-js";
import { createStore } from "solid-js/store";
import { InputRenderable, type Renderable } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/solid";

export type DialogKind =
  | "updateAvailable" | "palette" | "sessions" | "sessionActions" | "sessionRename" | "sessionDeleteConfirm"
  | "models" | "theme" | "agents" | "settings" | "keybindEdit" | "mcp" | "mcpAddName"
  | "mcpAddCommand" | "mcpAddRemoteName" | "mcpAddRemoteUrl" | "providers" | "providerAuth" | "providerAdd" | "btwAnswer"
  | "sessionFind" | "sessionFork" | "status" | "usage" | "timeline" | "timelineActions" | "worktrees" | "diffs" | "diffView" | "git" | "tools" | "help";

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

type DialogEntry = { state: DialogState; items: DialogItem[]; onClose?: () => void };
export type DialogStateUpdate = DialogState | undefined | ((current: DialogState | undefined) => DialogState | undefined);
export type DialogItemsUpdate = DialogItem[] | ((current: DialogItem[]) => DialogItem[]);

export interface DialogSnapshot {
  readonly dialog: DialogState | undefined;
  readonly dialogItems: DialogItem[];
  readonly stack: readonly DialogState[];
}

export interface DialogContextValue extends DialogSnapshot {
  getSnapshot(): DialogSnapshot;
  setDialog(next: DialogStateUpdate): void;
  setDialogItems(next: DialogItemsUpdate): void;
  open(state: DialogState, items?: DialogItem[], onClose?: () => void): void;
  push(state: DialogState, items?: DialogItem[], onClose?: () => void): void;
  pop(): void;
  close(): void;
}

/** Solid-native dialog state. Each stack entry owns its own list and close lifecycle. */
export function createDialogState(): DialogContextValue {
  const [store, setStore] = createStore<{ entries: DialogEntry[] }>({ entries: [] });
  const snapshot = (): DialogSnapshot => {
    const top = store.entries.at(-1);
    return {
      dialog: top?.state,
      dialogItems: top?.items ?? [],
      stack: store.entries.map((entry) => entry.state),
    };
  };

  return {
    get dialog() {
      return store.entries.at(-1)?.state;
    },
    get dialogItems() {
      return store.entries.at(-1)?.items ?? [];
    },
    get stack() {
      return store.entries.map((entry) => entry.state);
    },
    getSnapshot: snapshot,
    setDialog(next) {
      const current = store.entries.at(-1);
      const resolved = typeof next === "function" ? next(current?.state) : next;
      if (!resolved) {
        for (const entry of store.entries) entry.onClose?.();
        setStore("entries", []);
        return;
      }
      const entry = { state: resolved, items: current?.items ?? [], onClose: current?.onClose };
      setStore("entries", store.entries.length
        ? [...store.entries.slice(0, -1), entry]
        : [entry]);
    },
    setDialogItems(next) {
      const current = store.entries.at(-1);
      if (!current) return;
      const items = typeof next === "function" ? next(current.items) : next;
      setStore("entries", [...store.entries.slice(0, -1), { ...current, items }]);
    },
    open(state, items = [], onClose) {
      for (const entry of store.entries) entry.onClose?.();
      setStore("entries", [{ state, items, onClose }]);
    },
    push(state, items = [], onClose) {
      setStore("entries", [...store.entries, { state, items, onClose }]);
    },
    pop() {
      const current = store.entries.at(-1);
      if (!current) return;
      current.onClose?.();
      setStore("entries", store.entries.slice(0, -1));
    },
    close() {
      for (const entry of store.entries) entry.onClose?.();
      setStore("entries", []);
    },
  };
}

const DialogContext = createContext<DialogContextValue>();

export function DialogProvider(props: ParentProps) {
  const state = createDialogState();
  const renderer = useRenderer();
  let focus: Renderable | null = null;

  const refocus = () => {
    setTimeout(() => {
      if (state.stack.length || !focus || focus.isDestroyed) return;
      const contains = (item: Renderable): boolean => {
        if (item === focus) return true;
        return item.getChildren().some(contains);
      };
      if (contains(renderer.root)) focus.focus();
    }, 1);
  };

  const value: DialogContextValue = {
    get dialog() { return state.dialog; },
    get dialogItems() { return state.dialogItems; },
    get stack() { return state.stack; },
    getSnapshot: state.getSnapshot,
    setDialog(next) {
      state.setDialog(next);
      if (!state.stack.length) refocus();
    },
    setDialogItems: state.setDialogItems,
    open(dialog, items, onClose) {
      if (!state.stack.length) {
        focus = renderer.currentFocusedRenderable;
        focus?.blur();
      }
      state.open(dialog, items, onClose);
    },
    push: state.push,
    pop() {
      state.pop();
      if (!state.stack.length) refocus();
    },
    close() {
      state.close();
      refocus();
    },
  };

  useKeyboard((key) => {
    if (!value.stack.length || key.eventType === "release") return;
    if (key.name === "escape") {
      key.preventDefault();
      key.stopPropagation();
      if (renderer.getSelection()) {
        renderer.clearSelection();
        return;
      }
      value.pop();
      return;
    }
    if (key.ctrl && key.name === "c") {
      key.preventDefault();
      key.stopPropagation();
      if (renderer.getSelection()) {
        renderer.clearSelection();
        return;
      }
      const editor = renderer.currentFocusedEditor;
      if (editor?.plainText) {
        if (editor instanceof InputRenderable) editor.value = "";
        else editor.setText("");
        return;
      }
      value.pop();
    }
  });

  return <DialogContext.Provider value={value}>{props.children}</DialogContext.Provider>;
}

export function useDialog(): DialogContextValue {
  const value = useContext(DialogContext);
  if (!value) throw new Error("useDialog must be used inside DialogProvider");
  return value;
}
