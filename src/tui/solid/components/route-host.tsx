/** @jsxImportSource @opentui/solid */
import { Match, Switch, type JSX } from "solid-js";
import type { Session } from "../../../core/session/model.js";
import type { ViewLine } from "../../viewport.js";
import type { ThemeColors } from "../../themes.js";
import { useRoute } from "../context/route.js";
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
  homeComposer: () => JSX.Element;
  showSidebar: boolean;
  showScrollbar: boolean;
  lines: readonly ViewLine[];
  scrollOffset: number;
  onScrollOffsetChange: (offset: number) => void;
}) {
  const route = useRoute();

  return (
    <Switch fallback={
      <HomeScreen
        height={props.height}
        directory={props.directory}
        colors={props.colors}
        sessions={props.sessions}
        showRecent={props.width >= 100}
        onSelectSession={props.onSelectSession}
        composer={props.homeComposer}
      />
    }>
      <Match when={route.data.type === "home"}>
        <HomeScreen
          height={props.height}
          directory={props.directory}
          colors={props.colors}
          sessions={props.sessions}
          showRecent={props.width >= 100}
          onSelectSession={props.onSelectSession}
          composer={props.homeComposer}
        />
      </Match>
      <Match when={route.data.type === "session"}>
        <SessionScreen
          height={props.height}
          sidebarWidth={26}
          showSidebar={props.showSidebar && props.width >= 100}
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
