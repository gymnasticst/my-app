/** @jsxImportSource @opentui/solid */
import { createMemo, Match, Switch, type JSX } from "solid-js";
import type { Session } from "../../../core/session/model.js";
import type { ViewLine } from "../../viewport.js";
import type { TodoItem } from "../../../core/session/model.js";
import type { ThemeColors } from "../../themes.js";
import { useRoute } from "../context/route.js";
import { sessionFrameLayout, sessionSidebarFits } from "../../layout.js";
import type { SessionListItem } from "./session-sidebar.js";
import { HomeScreen } from "../routes/home.js";
import { SessionScreen } from "../routes/session.js";

/** Owns route selection and composes the route-specific screen tree. */
export function RouteHost(props: {
  height: number;
  width: number;
  directory: string;
  colors: ThemeColors;
  sessions: readonly SessionListItem[];
  currentSessionId?: string;
  activeSession?: Session;
  onSelectSession: (id: string) => void;
  homeComposer: (props: { width: number }) => JSX.Element;
  sessionComposer: (props: { width: number }) => JSX.Element;
  modelConfigured: boolean;
  model?: string;
  agent: string;
  onSelectModel: () => void;
  onSelectAgent: () => void;
  showSidebar: boolean;
  sidebarWidth: number;
  onSidebarWidthChange: (width: number) => void;
  showScrollbar: boolean;
  lines: readonly ViewLine[];
  todos: TodoItem[];
  scrollOffset: number;
  onScrollOffsetChange: (offset: number) => void;
}) {
  const route = useRoute();
  const frame = createMemo(() => sessionFrameLayout(
    props.width,
    props.showSidebar && sessionSidebarFits(props.width, props.sidebarWidth),
    props.showScrollbar,
    props.sidebarWidth,
  ));

  return (
    <Switch fallback={null}>
      <Match when={route.data.type === "home"}>
        <HomeScreen
          height={props.height}
          width={props.width}
          directory={props.directory}
          colors={props.colors}
          sessions={props.sessions}
          showRecent={props.width >= 100}
          onSelectSession={props.onSelectSession}
          composer={props.homeComposer}
          modelConfigured={props.modelConfigured}
          model={props.model}
          agent={props.agent}
          onSelectModel={props.onSelectModel}
          onSelectAgent={props.onSelectAgent}
        />
      </Match>
      <Match when={route.data.type === "session"}>
        <SessionScreen
          height={props.height}
          width={props.width}
          composer={props.sessionComposer}
          sidebarWidth={frame().sidebarWidth}
          onSidebarWidthChange={props.onSidebarWidthChange}
          showSidebar={frame().sidebarWidth > 0}
          showScrollbar={props.showScrollbar}
          sessions={props.sessions}
          currentSessionId={props.currentSessionId}
          activeSession={props.activeSession}
          onSelectSession={props.onSelectSession}
          lines={props.lines}
          todos={props.todos}
          totalLines={props.lines.length}
          scrollOffset={props.scrollOffset}
          onScrollOffsetChange={props.onScrollOffsetChange}
          colors={props.colors}
        />
      </Match>
    </Switch>
  );
}
