/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
import { TextAttributes } from "@opentui/core";
import type { ThemeColors } from "../../themes.js";

export function PromptComposer(props: {
  height: number;
  borderColor: string;
  input: string;
  lines: readonly string[];
  cursorLine: number;
  cursorColumn: number;
  colors: ThemeColors;
  placeholder?: string;
}) {
  return (
    <box
      height={props.height}
      borderStyle="rounded"
      borderColor={props.borderColor}
      paddingLeft={1}
      paddingRight={1}
      flexDirection="column"
    >
      <For each={props.lines}>
        {(line, index) => (
          <text wrapMode="none" truncate>
            <Show
              when={props.input.length > 0 || index() !== 0}
              fallback={<>
                <span style={{ fg: props.colors.bg, bg: props.colors.text, attributes: TextAttributes.BOLD }}> </span>
                <span style={{ fg: props.colors.dim }}>
                  {props.placeholder ?? "Ask CodeAgent to build, fix or explain… (@ files, / commands, /image)"}
                </span>
              </>}
            >
              <Show when={index() === props.cursorLine} fallback={line || " "}>
                <CursorLine line={line} column={props.cursorColumn} colors={props.colors} />
              </Show>
            </Show>
          </text>
        )}
      </For>
    </box>
  );
}

function CursorLine(props: { line: string; column: number; colors: ThemeColors }) {
  if (props.column >= props.line.length) {
    return <>{props.line}<span style={{ fg: props.colors.bg, bg: props.colors.text, attributes: TextAttributes.BOLD }}> </span></>;
  }
  const char = props.line[props.column] ?? " ";
  return (
    <>
      {props.line.slice(0, props.column)}
      <span style={{ fg: props.colors.bg, bg: props.colors.text, attributes: TextAttributes.BOLD }}>{char}</span>
      {props.line.slice(props.column + 1)}
    </>
  );
}
