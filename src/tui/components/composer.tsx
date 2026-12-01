/** @jsxImportSource @opentui/react */
import React from "react";
import { Box, Text } from "../opentui-compat.js";
import type { ThemeColors } from "../themes.js";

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
    <Box
      height={props.height}
      borderStyle="round"
      borderColor={props.borderColor}
      paddingX={1}
      flexDirection="column"
    >
      {props.lines.map((line, index) => (
        <Text key={index} wrap="truncate-end">
          {props.input.length === 0 && index === 0 ? (
            <>
              <Text inverse> </Text>
              <Text color={props.colors.dim}>
                {props.placeholder ?? "Ask CodeAgent to build, fix or explain… (@ files, / commands, /image)"}
              </Text>
            </>
          ) : index === props.cursorLine ? (
            <CursorLine line={line} column={props.cursorColumn} />
          ) : (
            line || " "
          )}
        </Text>
      ))}
    </Box>
  );
}

function CursorLine(props: { line: string; column: number }) {
  if (props.column >= props.line.length) {
    return <>{props.line}<Text inverse> </Text></>;
  }
  const char = props.line[props.column] ?? " ";
  return (
    <>
      {props.line.slice(0, props.column)}
      <Text inverse>{char}</Text>
      {props.line.slice(props.column + 1)}
    </>
  );
}
