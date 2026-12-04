/** @jsxImportSource @opentui/solid */
import { RGBA, TextAttributes } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { Show, type JSX, type ParentProps } from "solid-js";
import { useDialog } from "../context/dialog.js";

export type DialogSize = "medium" | "large" | "xlarge";
export const DIALOG_INSET = 3;

export function dialogWidth(size: DialogSize) {
  if (size === "xlarge") return 116;
  if (size === "large") return 88;
  return 60;
}

/** Shared full-screen dialog surface; dialog content and lifecycle are owned by DialogProvider. */
export function Dialog(props: ParentProps<{
  size?: DialogSize;
  centered?: boolean;
  width?: number;
  height?: number;
  backgroundColor: string;
  borderColor?: string;
  onClose: () => void;
}>) {
  const dimensions = useTerminalDimensions();
  const renderer = useRenderer();
  let dismiss = false;

  return (
    <box
      onMouseDown={() => {
        dismiss = !!renderer.getSelection();
      }}
      onMouseUp={() => {
        if (dismiss) {
          dismiss = false;
          return;
        }
        props.onClose();
      }}
      width={dimensions().width}
      height={dimensions().height}
      alignItems="center"
      justifyContent={props.centered ? "center" : undefined}
      position="absolute"
      zIndex={3000}
      paddingTop={props.centered ? 0 : dimensions().height / 4}
      left={0}
      top={0}
      backgroundColor={RGBA.fromInts(0, 0, 0, 150)}
    >
      <box
        onMouseUp={(event: { stopPropagation(): void }) => {
          if (renderer.getSelection()?.getSelectedText()) return;
          dismiss = false;
          event.stopPropagation();
        }}
        width={props.width ?? dialogWidth(props.size ?? "medium")}
        height={props.height}
        maxWidth={dimensions().width - 2}
        backgroundColor={props.backgroundColor}
        paddingTop={1}
        overflow="hidden"
      >
        {props.children}
      </box>
    </box>
  );
}

export function DialogHeader(props: ParentProps<{
  title: string;
  description?: string;
  closeLabel?: string;
  accentColor: string;
  mutedColor: string;
  onClose?: () => void;
}>) {
  const dialog = useDialog();
  const close = () => (props.onClose ?? dialog.pop)();

  return (
    <box flexDirection="column" gap={1} paddingLeft={DIALOG_INSET} paddingRight={DIALOG_INSET}>
      <box flexDirection="row" justifyContent="space-between" gap={1}>
        <text fg={props.accentColor} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
          {props.title}
        </text>
        <text fg={props.mutedColor} flexShrink={0} wrapMode="none" onMouseUp={close}>
          {props.closeLabel ?? "esc"}
        </text>
      </box>
      <Show when={props.description}>
        <text fg={props.mutedColor} wrapMode="word">{props.description}</text>
      </Show>
      {props.children}
    </box>
  );
}

export function DialogFooter(props: ParentProps<{ text?: string; mutedColor: string }>) {
  return (
    <Show when={props.text || props.children}>
      <box flexDirection="row" paddingLeft={DIALOG_INSET} paddingRight={DIALOG_INSET}>
        <Show when={props.text}>
          <text fg={props.mutedColor} wrapMode="word">{props.text}</text>
        </Show>
        {props.children}
      </box>
    </Show>
  );
}

/** Shared dialog layout: header, body and footer use the same insets and vertical rhythm. */
export function DialogLayout(props: ParentProps<{
  title: string;
  description?: string;
  footer?: string;
  accentColor: string;
  mutedColor: string;
  onClose: () => void;
}>) {
  return (
    <box height="100%" flexDirection="column" paddingTop={1} paddingBottom={1} gap={1} overflow="hidden">
      <DialogHeader
        title={props.title}
        description={props.description}
        accentColor={props.accentColor}
        mutedColor={props.mutedColor}
        onClose={props.onClose}
      />
      <box flexGrow={1} minHeight={0} overflow="hidden" paddingLeft={DIALOG_INSET} paddingRight={DIALOG_INSET}>
        {props.children}
      </box>
      <DialogFooter text={props.footer} mutedColor={props.mutedColor} />
    </box>
  );
}

export function DialogBleed(props: ParentProps) {
  return <box marginLeft={-DIALOG_INSET} marginRight={-DIALOG_INSET}>{props.children}</box>;
}

export function DialogButtons(props: {
  buttons: { label: string; run: () => void }[];
  active: number;
  onActive?: (index: number) => void;
}) {
  return (
    <box flexDirection="row" justifyContent="flex-end">
      {props.buttons.map((button, index) => (
        <box paddingLeft={1} paddingRight={1} onMouseOver={() => props.onActive?.(index)} onMouseUp={button.run}>
          <text attributes={props.active === index ? TextAttributes.BOLD : undefined}>{button.label}</text>
        </box>
      ))}
    </box>
  );
}
