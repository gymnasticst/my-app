/** @jsxImportSource @opentui/solid */
import { For, Show, type JSX } from "solid-js";
import { truncate } from "../../../util/text.js";
import type { SessionListItem } from "../components/session-sidebar.js";
import type { ThemeColors } from "../../themes.js";

/** Home route: centered project entry point with quick access to recent sessions. */
export function HomeScreen(props: {
  height: number;
  width: number;
  directory: string;
  colors: ThemeColors;
  sessions: readonly SessionListItem[];
  showRecent: boolean;
  composer: (props: { width: number }) => JSX.Element;
  modelConfigured: boolean;
  model?: string;
  agent: string;
  onSelectModel: () => void;
  onSelectAgent: () => void;
  onSelectSession: (id: string) => void;
}) {
  const composerWidth = () => Math.max(1, Math.min(75, props.width - 2 - (props.showRecent && props.sessions.length > 0 ? 31 : 0)));
  const Composer = props.composer;

  return (
    <box flexDirection="row" height={props.height} paddingLeft={1} paddingRight={1} overflow="hidden" gap={1}>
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
      <Show when={props.showRecent && props.sessions.length > 0}>
        <box
          width={30}
          height={props.height}
          flexDirection="column"
          borderStyle="rounded"
          borderColor={props.colors.border}
          paddingLeft={1}
          paddingRight={1}
          overflow="hidden"
          gap={1}
        >
          <text fg={props.colors.accent} attributes={1} wrapMode="none">Recent sessions</text>
          <For each={props.sessions.slice(0, 8)}>
            {(session) => (
              <text
                fg={props.colors.muted}
                wrapMode="none"
                truncate
                onMouseUp={() => props.onSelectSession(session.id)}
              >
                {truncate(session.title, 26)}
              </text>
            )}
          </For>
          <text fg={props.colors.dim} wrapMode="none">Ctrl+O · browse all</text>
        </box>
      </Show>
    </box>
  );
}
