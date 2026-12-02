/** @jsxImportSource @opentui/solid */
import { createMemo, Match, Switch, type JSX } from "solid-js";
import type { Session } from "../../../core/session/model.js";
import type { ViewLine } from "../../viewport.js";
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
  homeComposer: (width: number) => JSX.Element;
  modelConfigured: boolean;
  showSidebar: boolean;
  showScrollbar: boolean;
  lines: readonly ViewLine[];
  scrollOffset: number;
  onScrollOffsetChange: (offset: number) => void;
}) {
  const route = useRoute();
  const frame = createMemo(() => sessionFrameLayout(
    props.width,
    props.showSidebar && sessionSidebarFits(props.width),
    props.showScrollbar,
  ));

  return (
    <Switch fallback={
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
      />
    }>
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
        />
      </Match>
      <Match when={route.data.type === "session"}>
        <SessionScreen
          height={props.height}
          sidebarWidth={frame().sidebarWidth}
          showSidebar={frame().sidebarWidth > 0}
          showScrollbar={props.showScrollbar}
          sessions={props.sessions}
          currentSessionId={props.currentSessionId}
          activeSession={props.activeSession}
          onSelectSession={props.onSelectSession}
          lines={props.lines}
          totalLines={props.lines.length}
          scrollOffset={props.scrollOffset}
          onScrollOffsetChange={props.onScrollOffsetChange}
          colors={props.colors}
        />
      </Match>
    </Switch>
  );
}
