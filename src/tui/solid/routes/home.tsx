/** @jsxImportSource @opentui/solid */
import { Show, type JSX } from "solid-js";
import type { ThemeColors } from "../../themes.js";
import { BRAND, VERSION } from "../../../brand.js";

/**
 * Home route keeps the composer central and replaces decorative branding with
 * compact operational metadata: installed version, source repository and cwd.
 */
export function HomeScreen(props: {
  height: number;
  width: number;
  directory: string;
  colors: ThemeColors;
  shellMode: boolean;
  composer: (props: { width: number; placeholder: string; onCompletionSelect?: (index: number) => void }) => JSX.Element;
}) {
  const composerWidth = () => Math.max(1, Math.min(75, props.width - 4));
  const metadataWidth = () => Math.max(1, Math.min(76, props.width - 4));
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
      <box width={metadataWidth()} flexShrink={0} alignItems="center" gap={1}>
        <text fg={props.colors.text} attributes={1} selectable={false} wrapMode="none">
          CodeAgent · v{VERSION}
        </text>
        <text fg={props.colors.muted} selectable={false} wrapMode="none" truncate>
          Repository  {BRAND.website.replace("https://", "")}
        </text>
        <Show when={props.width >= 48}>
          <text fg={props.colors.dim} selectable={false} wrapMode="none" truncate>
            Project  {props.directory}
          </text>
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
