/** @jsxImportSource @opentui/solid */
import { createMemo, Match, Switch, type JSX, type Accessor } from "solid-js";
import type { ViewLine } from "../../viewport.js";
import type { ThemeColors } from "../../themes.js";
import { useRoute } from "../context/route.js";
import { useSession } from "../context/session.js";
import { useTuiState } from "../context/tui-state.js";
import { sessionFrameLayout, sessionSidebarFits } from "../../layout.js";
import { HomeScreen } from "../routes/home.js";
import { SessionScreen } from "../routes/session.js";

/** Owns route selection and composes the route-specific screen tree. */
export function RouteHost(props: {
  height: number;
  width: number;
  directory: string;
  colors: ThemeColors;
  homeComposer: (props: { width: number; placeholder: string; onCompletionSelect?: (index: number) => void }) => JSX.Element;
  homeShellMode: boolean;
  sessionComposer: (props: { width: number; onCompletionSelect?: (index: number) => void }) => JSX.Element;
  onCompletionSelect: (index: number) => void;
  onSidebarWidthChange: (width: number) => void;
  transcript: Accessor<readonly ViewLine[]>;
  findQuery: string;
  onScrollHeightChange: (height: number) => void;
}) {
  const route = useRoute();
  const session = useSession();
  const state = useTuiState();
  const activeSession = () => session.activeSession;
  const sidebarWidth = () => state.sidebarWidth();
  const frame = createMemo(() => sessionFrameLayout(
    props.width,
    state.showSidebar() && sessionSidebarFits(props.width, sidebarWidth()),
    state.showScrollbar(),
    sidebarWidth(),
  ));

  return (
    <Switch fallback={null}>
      <Match when={route.data.type === "home"}>
        <HomeScreen
          height={props.height}
          width={props.width}
          directory={props.directory}
          colors={props.colors}
          shellMode={props.homeShellMode}
          composer={(composerProps) => props.homeComposer({ ...composerProps, onCompletionSelect: props.onCompletionSelect })}
        />
      </Match>
      <Match when={route.data.type === "session"}>
        <SessionScreen
          height={props.height}
          width={props.width}
          composer={(composerProps) => props.sessionComposer({ ...composerProps, onCompletionSelect: props.onCompletionSelect })}
          sidebarWidth={frame().sidebarWidth}
          onSidebarWidthChange={props.onSidebarWidthChange}
          showSidebar={frame().sidebarWidth > 0}
          showScrollbar={state.showScrollbar()}
          activeSession={activeSession()}
          lines={props.transcript()}
          todos={state.todos()}
          messages={state.messages()}
          goal={state.goal()}
          busy={state.busy()}
          highlightQuery={props.findQuery}
          totalLines={props.transcript().length}
          scrollOffset={state.scrollOffset()}
          onScrollOffsetChange={state.setScrollOffset}
          onScrollHeightChange={props.onScrollHeightChange}
          colors={props.colors}
        />
      </Match>
      <Match when={route.data.type === "plugin"}>
        <box flexGrow={1} alignItems="center" justifyContent="center" padding={2} gap={1}>
          <text fg={props.colors.text} attributes={1}>Plugin route unavailable</text>
          <text fg={props.colors.muted}>
            {route.data.type === "plugin" ? route.data.name : ""}
          </text>
          <text fg={props.colors.dim}>This route has no registered renderer.</text>
        </box>
      </Match>
    </Switch>
  );
}
