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

type DialogEntry = { state: DialogState; items: DialogItem[] };
export type DialogStateUpdate = DialogState | undefined | ((current: DialogState | undefined) => DialogState | undefined);
export type DialogItemsUpdate = DialogItem[] | ((current: DialogItem[]) => DialogItem[]);

export interface DialogSnapshot {
  readonly dialog: DialogState | undefined;
  readonly dialogItems: DialogItem[];
  readonly stack: readonly DialogState[];
}

export interface DialogStore extends DialogSnapshot {
  getSnapshot(): DialogSnapshot;
  subscribe(listener: () => void): () => void;
  setDialog(next: DialogStateUpdate): void;
  setDialogItems(next: DialogItemsUpdate): void;
  open(state: DialogState, items?: DialogItem[]): void;
  push(state: DialogState, items?: DialogItem[]): void;
  pop(): void;
  close(): void;
}

/** Framework-neutral dialog stack consumed by the active SolidJS TUI. */
export function createDialogStore(): DialogStore {
  let entries: DialogEntry[] = [];
  const listeners = new Set<() => void>();
  let snapshot: DialogSnapshot = { dialog: undefined, dialogItems: [], stack: [] };

  const publish = () => {
    const top = entries.at(-1);
    snapshot = {
      dialog: top?.state,
      dialogItems: top?.items ?? [],
      stack: entries.map((entry) => entry.state),
    };
    for (const listener of [...listeners]) listener();
  };

  return {
    get dialog() { return snapshot.dialog; },
    get dialogItems() { return snapshot.dialogItems; },
    get stack() { return snapshot.stack; },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setDialog(next) {
      const current = entries.at(-1);
      const resolved = typeof next === "function" ? next(current?.state) : next;
      if (!resolved) {
        if (entries.length) { entries = []; publish(); }
        return;
      }
      const entry = { state: resolved, items: current?.items ?? [] };
      entries = entries.length ? [...entries.slice(0, -1), entry] : [entry];
      publish();
    },
    setDialogItems(next) {
      const current = entries.at(-1);
      if (!current) return;
      const items = typeof next === "function" ? next(current.items) : next;
      entries = [...entries.slice(0, -1), { ...current, items }];
      publish();
    },
    open(state, items = []) {
      entries = [{ state, items }];
      publish();
    },
    push(state, items = []) {
      entries = [...entries, { state, items }];
      publish();
    },
    pop() {
      if (!entries.length) return;
      entries = entries.slice(0, -1);
      publish();
    },
    close() {
      if (!entries.length) return;
      entries = [];
      publish();
    },
  };
}
