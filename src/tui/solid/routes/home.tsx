/** @jsxImportSource @opentui/solid */
import { Show, type JSX } from "solid-js";
import type { ThemeColors } from "../../themes.js";

/** Home route: centered project entry point and composer, matching the OpenCode home surface. */
export function HomeScreen(props: {
  height: number;
  width: number;
  directory: string;
  colors: ThemeColors;
  composer: (props: { width: number }) => JSX.Element;
  modelConfigured: boolean;
  model?: string;
  agent: string;
  onSelectModel: () => void;
  onSelectAgent: () => void;
}) {
  const composerWidth = () => Math.max(1, Math.min(75, props.width - 2));
  const Composer = props.composer;

  return (
    <box flexDirection="column" height={props.height} paddingLeft={1} paddingRight={1} overflow="hidden" gap={1}>
      <box flexGrow={1} height={props.height} flexDirection="column" justifyContent="center" alignItems="center" gap={1} overflow="hidden">
        <text fg={props.colors.accent} attributes={1} wrapMode="none">CodeAgent</text>
        <text fg={props.colors.text} wrapMode="none">AI coding agent for your terminal</text>
        <text fg={props.colors.muted} wrapMode="none" truncate>{props.directory}</text>
        <box height={1} />
        <text fg={props.colors.assistant} attributes={1} wrapMode="none">Start a task</text>
        <text fg={props.colors.text} wrapMode="none">Describe what you want to build, inspect, or change.</text>
        <text fg={props.colors.dim} wrapMode="none">Use @ for files · / for commands · Ctrl+P for the command palette</text>
        <box flexDirection="row" gap={2} paddingTop={1}>
          <text fg={props.modelConfigured ? props.colors.muted : props.colors.error} wrapMode="none" onMouseUp={props.onSelectModel}>
            Model · {props.model ?? "Select model"}
          </text>
          <text fg={props.colors.muted} wrapMode="none" onMouseUp={props.onSelectAgent}>
            Agent · {props.agent}
          </text>
        </box>
        <Show when={!props.modelConfigured}>
          <text fg={props.colors.dim} wrapMode="none">Connect a provider and choose a model before starting a task.</text>
        </Show>
        <box width="100%" maxWidth={75} paddingTop={1}>
          <Composer width={composerWidth()} />
        </box>
      </box>

    </box>
  );
}
