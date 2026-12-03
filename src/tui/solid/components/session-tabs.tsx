/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal, For, Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";
import { truncate } from "../../../util/text.js";
import { sessionTabsWindow } from "../../controllers/session-tabs.js";

export interface SessionTabItem {
  id: string;
  title: string;
}

export function SessionTabsBar(props: {
  sessions: readonly SessionTabItem[];
  activeSessionId?: string;
  colors: ThemeColors;
  slots?: number;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onMove?: (id: string, index: number) => void;
  canReopen?: boolean;
  onReopen?: () => void;
  onNew: () => void;
}) {
  const [draggedId, setDraggedId] = createSignal<string>();
  const selectedIndex = createMemo(() => Math.max(0, props.sessions.findIndex((session) => session.id === props.activeSessionId)));
  const window = createMemo(() => sessionTabsWindow(props.sessions.length, selectedIndex(), props.slots ?? 8));
  const visible = createMemo(() => props.sessions.slice(window().start, window().end));

  return (
    <box height={1} flexDirection="row" gap={2} paddingLeft={1} paddingRight={1} overflow="hidden">
      <Show when={window().before > 0}>
        <text fg={props.colors.dim} wrapMode="none">‹{window().before}</text>
      </Show>
      <For each={visible()}>
        {(session, index) => (
          <box flexDirection="row" gap={0}>
            <text
              fg={session.id === props.activeSessionId ? props.colors.accent : props.colors.muted}
              attributes={session.id === props.activeSessionId ? 1 : undefined}
              wrapMode="none"
              truncate
              onMouseUp={() => props.onSelect(session.id)}
            >
              <text
                fg={props.colors.dim}
                wrapMode="none"
                onMouseDown={() => setDraggedId(session.id)}
                onMouseUp={() => {
                  const source = draggedId();
                  setDraggedId(undefined);
                  if (source && source !== session.id) props.onMove?.(source, window().start + index());
                  else props.onSelect(session.id);
                }}
              >{String(window().start + index() + 1).padStart(2, " ")}</text>
              {session.id === props.activeSessionId ? "› " : "  "}{truncate(session.title, 13)}
            </text>
            <text fg={props.colors.dim} wrapMode="none" onMouseUp={() => props.onClose(session.id)}>×</text>
          </box>
        )}
      </For>
      <Show when={window().after > 0}>
        <text fg={props.colors.dim} wrapMode="none">+{window().after}</text>
      </Show>
      <Show when={props.canReopen}>
        <text fg={props.colors.accent} wrapMode="none" onMouseUp={props.onReopen}>[↶]</text>
      </Show>
      <text fg={props.colors.success} wrapMode="none" onMouseUp={props.onNew}>[+]</text>
    </box>
  );
}
