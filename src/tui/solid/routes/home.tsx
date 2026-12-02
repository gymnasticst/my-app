/** @jsxImportSource @opentui/solid */
import { Show, type JSX } from "solid-js";
import type { ThemeColors } from "../../themes.js";

/**
 * Home route follows OpenCode's entry-point hierarchy: a restrained product
 * mark and one focused prompt surface. Model and agent controls stay in the
 * shared status bar instead of being duplicated in the welcome screen.
 */
export function HomeScreen(props: {
  height: number;
  width: number;
  colors: ThemeColors;
  composer: (props: { width: number }) => JSX.Element;
}) {
  const composerWidth = () => Math.max(1, Math.min(75, props.width - 4));
  const Composer = props.composer;

  return (
    <box
      flexGrow={1}
      minHeight={0}
      alignItems="center"
      paddingLeft={props.width < 44 ? 1 : 2}
      paddingRight={props.width < 44 ? 1 : 2}
      overflow="hidden"
    >
      <box flexGrow={1} minHeight={0} />
      <Show when={props.height >= 12}>
        <box flexShrink={0}>
          <text fg={props.colors.accent} attributes={1} wrapMode="none" selectable={false}>
            CodeAgent
          </text>
        </box>
        <box height={1} flexShrink={0} />
      </Show>
      <box width="100%" maxWidth={75} paddingTop={1} flexShrink={0}>
        <Composer width={composerWidth()} />
      </box>
      <box flexGrow={1} minHeight={0} />
    </box>
  );
}
