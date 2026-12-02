/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js";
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
      borderStyle="round"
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
                <span style={{ inverse: true }}> </span>
                <span style={{ fg: props.colors.dim }}>
                  {props.placeholder ?? "Ask CodeAgent to build, fix or explain… (@ files, / commands, /image)"}
                </span>
              </>}
            >
              <Show when={index() === props.cursorLine} fallback={line || " "}>
                <CursorLine line={line} column={props.cursorColumn} />
              </Show>
            </Show>
          </text>
        )}
      </For>
    </box>
  );
}

function CursorLine(props: { line: string; column: number }) {
  if (props.column >= props.line.length) {
    return <>{props.line}<span style={{ inverse: true }}> </span></>;
  }
  const char = props.line[props.column] ?? " ";
  return (
    <>
      {props.line.slice(0, props.column)}
      <span style={{ inverse: true }}>{char}</span>
      {props.line.slice(props.column + 1)}
    </>
  );
}
