/** @jsxImportSource @opentui/solid */
import { For, Match, Switch } from "solid-js";
import { RGBA, SyntaxStyle, TextAttributes } from "@opentui/core";
import { createMemo } from "solid-js";
import { useRenderer } from "@opentui/solid";
import type { ThemeColors } from "../../themes.js";
import { stripToolStatusIcon, type ViewLine } from "../../viewport.js";
import { highlightSegments } from "../controllers/session-find.js";

function statusLabel(status: NonNullable<ViewLine["status"]>): string {
  if (status === "completed") return "DONE";
  if (status === "running") return "RUN";
  if (status === "error") return "FAIL";
  if (status === "denied") return "DENIED";
  return "WAIT";
}

/** Message-level transcript composition; row semantics stay in the viewport model. */
export function TranscriptMessage(props: {
  role?: "user" | "assistant";
  lines: readonly ViewLine[];
  colors: ThemeColors;
  highlightQuery: string;
}) {
  const renderer = useRenderer();
  const syntaxStyle = createMemo(() => SyntaxStyle.fromStyles({
    "markup.heading.1": { fg: RGBA.fromHex(props.colors.accent), bold: true },
    "markup.heading.2": { fg: RGBA.fromHex(props.colors.accent), bold: true },
    "markup.list": { fg: RGBA.fromHex(props.colors.secondary) },
    "markup.raw": { fg: RGBA.fromHex(props.colors.code) },
    "markup.link": { fg: RGBA.fromHex(props.colors.accent), underline: true },
    default: { fg: RGBA.fromHex(props.colors.text) },
  }, renderer.nativeScene));

  const highlighted = (value: string) => (
    <For each={highlightSegments(value, props.highlightQuery)}>
      {(segment) => segment.matched
        ? <span style={{ fg: props.colors.accent }}>{segment.text}</span>
        : segment.text}
    </For>
  );

  return (
    <box
      flexDirection="column"
      width="100%"
      backgroundColor={props.role === "user" ? props.colors.surface : undefined}
      overflow="hidden"
    >
      <For each={props.lines}>
        {(line) => (
          <Switch fallback={
            <text
              height={1}
              fg={line.dim ? props.colors.dim : (line.color ?? props.colors.text)}
              bg={line.background}
              attributes={(line.bold ? TextAttributes.BOLD : 0) | (line.italic ? TextAttributes.ITALIC : 0)}
              wrapMode="none"
              truncate
            >
              {highlighted(line.text)}
            </text>
          }>
            <Match when={line.markdown !== undefined}>
              <box paddingLeft={3} flexShrink={0}>
                <markdown
                  syntaxStyle={syntaxStyle()}
                  content={line.markdown!}
                  streaming={line.markdownStreaming ?? false}
                  tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: props.colors.border }}
                  conceal={true}
                  fg={props.colors.text}
                  bg={props.role === "user" ? props.colors.surface : undefined}
                />
              </box>
            </Match>
            <Match when={line.kind === "message-header"}>
              <box height={1} flexDirection="row" paddingLeft={1}>
                <text
                  height={1}
                  fg={line.color ?? props.colors.text}
                  attributes={TextAttributes.BOLD}
                  wrapMode="none"
                  truncate
                >
                  {highlighted(line.text)}
                </text>
              </box>
            </Match>
            <Match when={line.kind === "tool-group"}>
              <box height={1} paddingLeft={1} backgroundColor={props.colors.surface}>
                <text height={1} fg={line.color ?? props.colors.secondary} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
                  {highlighted(line.text)}
                </text>
              </box>
            </Match>
            <Match when={line.kind === "tool" && Boolean(line.status)}>
              <box height={1} flexDirection="row" gap={1} paddingLeft={1}>
                <text fg={line.status === "completed" ? props.colors.success : line.status === "error" ? props.colors.error : line.status === "denied" ? props.colors.warning : props.colors.accent} wrapMode="none">
                  {statusLabel(line.status!)}
                </text>
                <text fg={line.color ?? props.colors.text} wrapMode="none" truncate>
                  {highlighted(stripToolStatusIcon(line.text))}
                </text>
              </box>
            </Match>
            <Match when={line.kind === "tool-output" || line.kind === "tool-detail"}>
              <box height={1} paddingLeft={1} backgroundColor={props.colors.surface}>
                <text height={1} fg={line.color ?? props.colors.muted} wrapMode="none" truncate>
                  {highlighted(line.text)}
                </text>
              </box>
            </Match>
            <Match when={line.kind === "file" || line.kind === "image"}>
              <box height={1} paddingLeft={1}>
                <text height={1} fg={line.color ?? props.colors.secondary} wrapMode="none" truncate>
                  {highlighted(line.text)}
                </text>
              </box>
            </Match>
            <Match when={line.kind === "error"}>
              <box height={1} paddingLeft={1} backgroundColor={props.colors.surface}>
                <text height={1} fg={line.color ?? props.colors.error} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
                  {highlighted(line.text)}
                </text>
              </box>
            </Match>
            <Match when={line.kind === "reasoning"}>
              <text height={1} fg={line.color ?? props.colors.dim} attributes={TextAttributes.ITALIC} wrapMode="none" truncate>
                {highlighted(line.text)}
              </text>
            </Match>
          </Switch>
        )}
      </For>
    </box>
  );
}
