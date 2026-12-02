/** @jsxImportSource @opentui/solid */
import { TextareaRenderable, type KeyEvent } from "@opentui/core";
import { createEffect, onCleanup } from "solid-js";
import { appendFileSync } from "node:fs";
import type { ThemeColors } from "../../themes.js";

export interface PromptComposerHandle {
  focus(): void;
  blur(): void;
  clear(): void;
  getText(): string;
  getCursorOffset(): number;
  setText(value: string, cursorOffset?: number): void;
  isFocused(): boolean;
}

export function PromptComposer(props: {
  height: number;
  borderColor: string;
  colors: ThemeColors;
  value?: string;
  disabled?: boolean;
  placeholder?: string;
  onChange?: (value: string, cursorOffset?: number) => void;
  onSubmit?: (value: string) => void;
  onInterrupt?: () => void;
  onReady?: (handle: PromptComposerHandle | undefined) => void;
}) {
  let input: TextareaRenderable | undefined;
  let disposed = false;
  const traceInput = (label: string, value: unknown) => {
    const path = process.env.CODEAGENT_DEBUG_TUI_LOG;
    if (process.env.CODEAGENT_DEBUG_TUI === "1" && path) {
      appendFileSync(path, label + " " + JSON.stringify(value) + "\n", { mode: 0o600 });
    }
  };

  const handle: PromptComposerHandle = {
    focus: () => input?.focus(),
    blur: () => input?.blur(),
    clear: () => {
      input?.setText("");
      props.onChange?.("");
    },
    getText: () => input?.plainText ?? "",
    getCursorOffset: () => input?.cursorOffset ?? 0,
    setText: (value, cursorOffset) => {
      input?.setText(value);
      if (input && cursorOffset !== undefined) input.cursorOffset = Math.max(0, Math.min(value.length, cursorOffset));
    },
    isFocused: () => input?.focused ?? false,
  };

  createEffect(() => {
    const value = props.value;
    if (input && value !== undefined && input.plainText !== value) {
      input.setText(value);
    }
  });

  createEffect(() => {
    const disabled = Boolean(props.disabled);
    const current = input;
    if (!current || disposed) return;
    queueMicrotask(() => {
      if (disposed || current.isDestroyed) return;
      if (disabled) current.blur();
      else current.focus();
    });
  });

  onCleanup(() => {
    disposed = true;
    props.onReady?.(undefined);
  });

  return (
    <box
      width="100%"
      height={Math.max(3, props.height)}
      borderStyle="rounded"
      borderColor={props.borderColor}
      paddingLeft={1}
      paddingRight={1}
      flexDirection="column"
    >
      <textarea
        width="100%"
        minHeight={1}
        maxHeight={Math.max(1, props.height - 2)}
        placeholder={props.placeholder ?? "Ask CodeAgent to build, fix or explain… (@ files, / commands, /image)"}
        placeholderColor={props.colors.dim}
        textColor={props.colors.text}
        focusedTextColor={props.colors.text}
        onContentChange={() => {
          traceInput("textarea-content", { id: input?.id, x: input?.x, y: input?.y, width: input?.width, height: input?.height, focused: input?.focused, text: input?.plainText ?? "", cursor: input?.cursorOffset ?? 0 });
          props.onChange?.(input?.plainText ?? "", input?.cursorOffset ?? 0);
        }}
        onKeyDown={(event: KeyEvent) => {
          traceInput("textarea-keydown", { name: event.name, sequence: event.sequence, ctrl: event.ctrl, focused: input?.focused ?? false });
          if (event.name === "escape" && props.onInterrupt) {
            event.preventDefault();
            props.onInterrupt();
            return;
          }
          if (props.disabled) event.preventDefault();
        }}
        onSubmit={() => {
          if (props.disabled) return;
          // Defer twice so terminal IME composition is committed before reading.
          setTimeout(() => setTimeout(() => {
            if (!props.disabled) props.onSubmit?.(input?.plainText ?? "");
          }, 0), 0);
        }}
        ref={(renderable: TextareaRenderable) => {
          input = renderable;
          if (props.value !== undefined && renderable.plainText !== props.value) {
            renderable.setText(props.value);
          }
          // OpenTUI registers focusable renderables when they enter the retained
          // tree. Focusing from the ref callback can run before that insertion.
          queueMicrotask(() => {
            if (disposed || renderable.isDestroyed) return;
            if (props.disabled) renderable.blur();
            else renderable.focus();
            props.onReady?.(handle);
          });
        }}
      />
    </box>
  );
}
