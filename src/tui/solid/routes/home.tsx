/** @jsxImportSource @opentui/solid */
import { Show, type JSX } from "solid-js";
import type { ThemeColors } from "../../themes.js";
import { CodeAgentLogo } from "../components/logo.js";

/**
 * Home route mirrors OpenCode's centered logo/prompt hierarchy while keeping
 * CodeAgent's provider, model and agent state connected to the shared runtime.
 */
export function HomeScreen(props: {
  height: number;
  width: number;
  colors: ThemeColors;
  shellMode: boolean;
  composer: (props: { width: number; placeholder: string; onCompletionSelect?: (index: number) => void }) => JSX.Element;
}) {
  const composerWidth = () => Math.max(1, Math.min(75, props.width - 4));
  const Composer = props.composer;
  const placeholder = props.shellMode
    ? "ls -la"
    : "Fix a TODO in the codebase";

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
      <box flexShrink={0}>
        <CodeAgentLogo width={props.width} height={props.height} colors={props.colors} />
        <Show when={props.width >= 22 && props.height >= 12}>
          <box alignItems="center">
            <text fg={props.colors.accent} attributes={1} selectable={false}>CodeAgent</text>
          </box>
        </Show>
      </box>
      <box height={1} flexShrink={0} />
      <box width="100%" maxWidth={75} paddingTop={1} flexShrink={0}>
        <Composer width={composerWidth()} placeholder={placeholder} />
      </box>
      <box flexGrow={1} minHeight={0} />
    </box>
  );
}
