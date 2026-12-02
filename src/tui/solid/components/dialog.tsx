/** @jsxImportSource @opentui/solid */
import { RGBA } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { Show, type ParentProps } from "solid-js";

/** Shared modal backdrop and panel used by every Solid TUI dialog. */
export function Dialog(props: ParentProps<{
  width?: number;
  height?: number;
  backgroundColor: string;
  borderColor: string;
  onClose: () => void;
}>) {
  const dimensions = useTerminalDimensions();
  const width = () => Math.max(1, Math.min(props.width ?? 88, dimensions().width - 2));
  const height = () => Math.max(1, Math.min(props.height ?? 14, dimensions().height - 2));

  return (
    <box
      position="absolute"
      zIndex={3000}
      left={0}
      top={0}
      width={dimensions().width}
      height={dimensions().height}
      alignItems="center"
      justifyContent="center"
      backgroundColor={RGBA.fromInts(0, 0, 0, 150)}
      onMouseUp={props.onClose}
    >
      <box
        width={width()}
        height={height()}
        maxWidth={Math.max(1, dimensions().width - 2)}
        borderStyle="rounded"
        borderColor={props.borderColor}
        backgroundColor={props.backgroundColor}
        overflow="hidden"
        onMouseUp={(event: { stopPropagation(): void }) => event.stopPropagation()}
      >
        {props.children}
      </box>
    </box>
  );
}

/** Standard title, description, body and footer layout for modal content. */
export function DialogLayout(props: ParentProps<{
  title: string;
  description?: string;
  footer?: string;
  accentColor: string;
  mutedColor: string;
  onClose: () => void;
}>) {
  return (
    <box
      height="100%"
      flexDirection="column"
      paddingTop={1}
      paddingBottom={1}
      paddingLeft={2}
      paddingRight={2}
      gap={1}
    >
      <box flexDirection="row" height={1} justifyContent="space-between">
        <text fg={props.accentColor} attributes={1} wrapMode="none" truncate>{props.title}</text>
        <text fg={props.mutedColor} wrapMode="none" onMouseUp={props.onClose}>esc</text>
      </box>
      <Show when={props.description}>
        <text fg={props.mutedColor} wrapMode="none" truncate>{props.description}</text>
      </Show>
      <box flexGrow={1} overflow="hidden">
        {props.children}
      </box>
      <Show when={props.footer}>
        <text fg={props.mutedColor} wrapMode="none" truncate>{props.footer}</text>
      </Show>
    </box>
  );
}
