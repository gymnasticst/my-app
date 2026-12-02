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
  homeComposer: (props: { width: number }) => JSX.Element;
  sessionComposer: (props: { width: number }) => JSX.Element;
  onSelectModel: () => void;
  onSelectAgent: () => void;
  onSidebarWidthChange: (width: number) => void;
  transcript: Accessor<readonly ViewLine[]>;
  findQuery: string;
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
          composer={props.homeComposer}
          modelConfigured={Boolean(state.model())}
          model={state.model()}
          agent={state.agentName()}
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
          colors={props.colors}
        />
      </Match>
    </Switch>
  );
}
