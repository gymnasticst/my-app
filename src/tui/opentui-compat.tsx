/** @jsxImportSource @opentui/react */
import React, { createContext, useContext } from "react";
import {
  TextAttributes,
  type BorderStyle,
} from "@opentui/core";
import {
  useKeyboard,
  usePaste as useOpenTuiPaste,
  useRenderer,
  useTerminalDimensions,
} from "@opentui/react";

const TextDepth = createContext(0);

type BoxProps = {
  children?: React.ReactNode;
  flexDirection?: "row" | "column";
  width?: number | "auto" | `${number}%`;
  height?: number | "auto" | `${number}%`;
  paddingX?: number;
  paddingY?: number;
  gap?: number;
  flexGrow?: number;
  flexShrink?: number;
  overflow?: "visible" | "hidden" | "scroll";
  borderStyle?: "single" | "double" | "round" | "rounded" | "heavy";
  borderColor?: string;
};

export function Box({
  children,
  flexDirection,
  width,
  height,
  paddingX,
  paddingY,
  gap,
  flexGrow,
  flexShrink,
  overflow,
  borderStyle,
  borderColor,
}: BoxProps) {
  const style = {
    flexDirection,
    width,
    height,
    paddingLeft: paddingX,
    paddingRight: paddingX,
    paddingTop: paddingY,
    paddingBottom: paddingY,
    gap,
    flexGrow,
    flexShrink,
    overflow,
  };

  const normalizedBorder: BorderStyle = borderStyle === "round" || borderStyle === "rounded"
    ? "rounded"
    : borderStyle === "double" || borderStyle === "heavy"
      ? borderStyle
      : "single";

  return (
    <box
      style={style}
      border={Boolean(borderStyle)}
      borderStyle={borderStyle ? normalizedBorder : undefined}
      borderColor={borderStyle ? borderColor : undefined}
    >
      {children}
    </box>
  );
}

type TextProps = {
  children?: React.ReactNode;
  color?: string;
  dimColor?: boolean;
  bold?: boolean;
  italic?: boolean;
  inverse?: boolean;
  underline?: boolean;
  wrap?: "truncate-end" | "wrap";
};

export function Text({
  children,
  color,
  dimColor,
  bold,
  italic,
  inverse,
  underline,
  wrap,
}: TextProps) {
  const depth = useContext(TextDepth);
  let attributes = TextAttributes.NONE;
  if (bold) attributes |= TextAttributes.BOLD;
  if (italic) attributes |= TextAttributes.ITALIC;
  if (dimColor) attributes |= TextAttributes.DIM;
  if (inverse) attributes |= TextAttributes.INVERSE;
  if (underline) attributes |= TextAttributes.UNDERLINE;

  const content = <TextDepth.Provider value={depth + 1}>{children}</TextDepth.Provider>;
  if (depth > 0) {
    return (
      <span fg={color} attributes={attributes}>
        {content}
      </span>
    );
  }

  return (
    <text
      fg={color}
      attributes={attributes}
      wrapMode={wrap === "truncate-end" ? "none" : "word"}
      truncate={wrap === "truncate-end"}
    >
      {content}
    </text>
  );
}

export function useApp() {
  const renderer = useRenderer();
  return { exit: () => renderer.destroy() };
}

export interface InputKey {
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  super: boolean;
  hyper: boolean;
  shift: boolean;
  escape: boolean;
  return: boolean;
  tab: boolean;
  backspace: boolean;
  delete: boolean;
  upArrow: boolean;
  downArrow: boolean;
  leftArrow: boolean;
  rightArrow: boolean;
  pageUp: boolean;
  pageDown: boolean;
  home: boolean;
  end: boolean;
}

type OpenTuiKeyEvent = {
  name: string;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
  option: boolean;
  super?: boolean;
  hyper?: boolean;
};

/** Convert OpenTUI key events to OpenCode-compatible key fields. */
export function mapInputKey(event: OpenTuiKeyEvent): InputKey {
  const name = event.name.toLowerCase();
  return {
    ctrl: event.ctrl,
    // OpenTUI reports terminal Alt/Option through meta/option.
    alt: event.meta || event.option,
    // The platform Meta key is exposed separately as super.
    meta: false,
    super: Boolean(event.super),
    hyper: Boolean(event.hyper),
    shift: event.shift,
    escape: name === "escape",
    return: name === "return" || name === "enter",
    tab: name === "tab",
    backspace: name === "backspace",
    delete: name === "delete",
    upArrow: name === "up",
    downArrow: name === "down",
    leftArrow: name === "left",
    rightArrow: name === "right",
    pageUp: name === "pageup",
    pageDown: name === "pagedown",
    home: name === "home",
    end: name === "end",
  };
}

export function useInput(handler: (input: string, key: InputKey) => void): void {
  useKeyboard((event) => {
    if (event.eventType === "release") return;
    const name = event.name.toLowerCase();
    const input = name === "space" ? " " : name === "linefeed" ? "\n" : name.length === 1 ? name : "";
    handler(input, mapInputKey(event));
  });
}

const pasteDecoder = new TextDecoder();

export function usePaste(handler: (text: string) => void): void {
  useOpenTuiPaste((event) => {
    if (event.metadata?.kind === "binary") return;
    const text = pasteDecoder.decode(event.bytes).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (text) handler(text);
  });
}

export function useTerminalSize(): { columns: number; rows: number } {
  const { width, height } = useTerminalDimensions();
  return {
    // Use the renderer's real dimensions. Artificial minimums make the root
    // layout wider/taller than small terminal windows and cause clipping.
    columns: Math.max(1, width),
    rows: Math.max(1, height),
  };
}
