/** @jsxImportSource @opentui/solid */
import { Show, type JSX } from "solid-js";
import { createPaneResize } from "../../controllers/pane-resize.js";
import { clampSessionTabsWidth, SESSION_SIDEBAR_WIDTH } from "../../layout.js";
import { SessionInfoSidebar } from "../components/session-info-sidebar.js";
import { TranscriptViewport } from "../components/transcript-viewport.js";
import type { GoalState, Session, SessionMessage } from "../../../core/session/model.js";
import type { ThemeColors } from "../../themes.js";
import type { ViewLine } from "../../viewport.js";
import type { TodoItem } from "../../../core/session/model.js";
import { TodoPanel } from "../components/todo-panel.js";

/** SolidJS port of the Session route composition. */
export function SessionScreen(props: {
  height: number;
  width: number;
  composer: (props: { width: number }) => JSX.Element;
  sidebarWidth: number;
  onSidebarWidthChange: (width: number) => void;
  showSidebar: boolean;
  showScrollbar: boolean;
  activeSession?: Session;
  lines: readonly ViewLine[];
  todos: TodoItem[];
  messages: readonly SessionMessage[];
  goal?: GoalState;
  busy: boolean;
  highlightQuery: string;
  totalLines: number;
  scrollOffset: number;
  onScrollOffsetChange?: (offset: number) => void;
  colors: ThemeColors;
}) {
  const todoHeight = () => props.todos.length ? Math.min(props.todos.length, 4) + 1 : 0;
  const contentHeight = () => Math.max(1, props.height - 6 - (props.todos.length ? 3 : 2) - todoHeight());
  const Composer = props.composer;
  const paneResize = createPaneResize({
    value: () => props.sidebarWidth,
    defaultValue: () => Math.min(SESSION_SIDEBAR_WIDTH, Math.floor(props.width / 2)),
    clamp: (width) => clampSessionTabsWidth(width, props.width),
    fromMouse: (event) => props.width - event.x - 1,
    contains: (event, width) => event.x >= props.width - width - 1 && event.x <= props.width - width,
    onCommit: props.onSidebarWidthChange,
  });
  const updated = () => props.activeSession?.updatedAt
    ? new Date(props.activeSession.updatedAt).toLocaleString()
    : "New session";

  return (
    <box flexDirection="column" height={props.height} paddingLeft={1} paddingRight={1} overflow="hidden" gap={1}>
      <box height={2} flexDirection="column" justifyContent="center" borderStyle="single" borderColor={props.colors.border} paddingLeft={1} paddingRight={1}>
        <box flexDirection="row" justifyContent="space-between" height={1}>
          <text fg={props.colors.text} attributes={1} wrapMode="none" truncate>
            {props.activeSession?.title ?? "New session"}
          </text>
          <text fg={props.colors.dim} wrapMode="none">SESSION</text>
        </box>
        <box flexDirection="row" gap={2} height={1}>
          <text fg={props.colors.muted} wrapMode="none" truncate>Agent · {props.activeSession?.agent ?? "build"}</text>
          <text fg={props.colors.muted} wrapMode="none" truncate>Model · {props.activeSession?.model ?? "not selected"}</text>
          <text fg={props.colors.dim} wrapMode="none" truncate>{updated()}</text>
        </box>
      </box>
      <box
        flexDirection="row"
        height={contentHeight()}
        overflow="hidden"
        gap={1}
        onMouseDrag={paneResize.onMouseDrag}
        onMouseDragEnd={paneResize.onMouseUp}
        onMouseUp={paneResize.onMouseUp}
      >
      <TranscriptViewport
        height={contentHeight()}
        lines={props.lines}
        totalLines={props.totalLines}
        scrollOffset={props.scrollOffset}
        onScrollOffsetChange={props.onScrollOffsetChange}
        showScrollbar={props.showScrollbar}
        colors={props.colors}
        highlightQuery={props.highlightQuery}
      />
      <Show when={props.showSidebar}>
        <box
          width={1}
          height="100%"
          onMouseOver={paneResize.onMouseOver}
          onMouseOut={paneResize.onMouseOut}
          onMouseDown={paneResize.onMouseDown}
        >
          <box
            width={1}
            height="100%"
            backgroundColor={paneResize.hovered() || paneResize.resizing() ? props.colors.border : undefined}
          />
        </box>
        <SessionInfoSidebar
          width={paneResize.size()}
          height={contentHeight()}
          activeSession={props.activeSession}
          messages={props.messages}
          todos={props.todos}
          goal={props.goal}
          busy={props.busy}
          colors={props.colors}
        />
      </Show>
      </box>
      <TodoPanel items={props.todos} colors={props.colors} />
      <Composer width={Math.max(1, props.width - 2)} />
    </box>
  );
}
