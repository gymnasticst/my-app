/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal, For, Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";
import { truncate } from "../../../util/text.js";
import { adaptiveSessionTabLayout } from "../../controllers/session-tabs-model.js";

export interface SessionTabItem {
  id: string;
  title: string;
}

export function SessionTabsBar(props: {
  sessions: readonly SessionTabItem[];
  activeSessionId?: string;
  colors: ThemeColors;
  width?: number;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onMove?: (id: string, index: number) => void;
  canReopen?: boolean;
  onReopen?: () => void;
  onNew: () => void;
}) {
  const [draggedId, setDraggedId] = createSignal<string>();
  const layout = createMemo(() => adaptiveSessionTabLayout(
    props.sessions.map((session) => ({ sessionID: session.id, title: session.title })),
    props.activeSessionId,
    Math.max(1, (props.width ?? 80) - 5 - (props.canReopen ? 4 : 0)),
  ));

  return (
    <box height={1} flexDirection="row" gap={0} paddingLeft={1} paddingRight={1} overflow="hidden" onMouseDragEnd={() => setDraggedId(undefined)}>
      <Show when={layout().before > 0}>
        <text fg={props.colors.dim} wrapMode="none">‹{layout().before}</text>
      </Show>
      <For each={layout().tabs}>
        {(session, index) => {
          const width = () => layout().widths[index()] ?? 8;
          const active = () => session.sessionID === props.activeSessionId;
          return (
            <box width={width()} flexShrink={0} flexDirection="row" gap={0}>
              <text
                fg={props.colors.dim}
                wrapMode="none"
                onMouseDown={() => setDraggedId(session.sessionID)}
                onMouseUp={() => {
                  const source = draggedId();
                  setDraggedId(undefined);
                  if (source && source !== session.sessionID) props.onMove?.(source, layout().start + index());
                  else props.onSelect(session.sessionID);
                }}
              >{String(layout().start + index() + 1).padStart(2, " ")}</text>
              <text
                fg={active() ? props.colors.accent : props.colors.muted}
                attributes={active() ? 1 : undefined}
                wrapMode="none"
                truncate
                onMouseUp={() => props.onSelect(session.sessionID)}
              >{active() ? "› " : "  "}{truncate(session.title ?? "", Math.max(1, width() - 6))}</text>
              <text fg={props.colors.dim} wrapMode="none" onMouseUp={() => props.onClose(session.sessionID)}>×</text>
            </box>
          );
        }}
      </For>
      <Show when={layout().after > 0}>
        <text fg={props.colors.dim} wrapMode="none">+{layout().after}</text>
      </Show>
      <Show when={props.canReopen}>
        <text fg={props.colors.accent} wrapMode="none" onMouseUp={props.onReopen}>[↶]</text>
      </Show>
      <text fg={props.colors.success} wrapMode="none" onMouseUp={props.onNew}>[+]</text>
    </box>
  );
}
