/** @jsxImportSource @opentui/solid */
import { decodePasteBytes, stripAnsiSequences, TextareaRenderable, type KeyEvent, type PasteEvent } from "@opentui/core";
import { createEffect, onCleanup } from "solid-js";
import { recordTuiTestState } from "../../test-state.js";
import type { ThemeColors } from "../../themes.js";
import type { ClipboardContent } from "../context/clipboard.js";
import { useClipboard } from "../context/clipboard.js";
import { expandPastedTextPlaceholders, summarizePastedText, type PastedTextEntry } from "../../prompt/paste.js";
import { CompletionList, type CompletionListItem } from "./completion-list.js";

export function normalizePromptPaste(bytes: Uint8Array): string {
  return decodePasteBytes(bytes).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export interface PromptComposerHandle {
  focus(): void;
  blur(): void;
  clear(): void;
  getText(): string;
  getCursorOffset(): number;
  setText(value: string, cursorOffset?: number, pasted?: readonly PastedTextEntry[]): void;
  getPastedText(): readonly PastedTextEntry[];
  expandText(value: string): string;
  insertText(value: string): void;
  isFocused(): boolean;
}

export function PromptComposer(props: {
  width: number;
  height: number;
  borderColor: string;
  colors: ThemeColors;
  value?: string;
  disabled?: boolean;
  placeholder?: string;
  onChange?: (value: string, cursorOffset?: number) => void;
  onSubmit?: (value: string, displayValue?: string, pasted?: readonly PastedTextEntry[]) => void;
  onInterrupt?: () => void;
  onClipboardPaste?: (content: ClipboardContent) => void;
  onPasteError?: (error: unknown) => void;
  completionItems?: readonly CompletionListItem[];
  selectedCompletionIndex?: number;
  onCompletionSelect?: (index: number) => void;
  onReady?: (handle: PromptComposerHandle | undefined) => void;
}) {
  const clipboard = useClipboard();
  let input: TextareaRenderable | undefined;
  const pastedText: PastedTextEntry[] = [];
  let disposed = false;
  let submitTimer: ReturnType<typeof setTimeout> | undefined;
  let imeSubmitTimer: ReturnType<typeof setTimeout> | undefined;
  let submitValue: string | undefined;

  const expandPastedText = (value: string) => expandPastedTextPlaceholders(value, pastedText);
  const insertPastedText = (rawText: string) => {
    if (!input) return;
    const normalized = stripAnsiSequences(rawText).replace(/\r\n?/g, "\n");
    const content = normalized.trim();
    const placeholder = summarizePastedText(content);
    if (placeholder) {
      pastedText.push({ placeholder, text: content });
      input.insertText(placeholder);
    } else {
      input.insertText(normalized);
    }
    props.onChange?.(input.plainText, input.cursorOffset);
  };

  const handle: PromptComposerHandle = {
    focus: () => input?.focus(),
    blur: () => input?.blur(),
    clear: () => {
      input?.setText("");
      pastedText.length = 0;
      props.onChange?.("");
    },
    getText: () => input?.plainText ?? props.value ?? "",
    getCursorOffset: () => input?.cursorOffset ?? 0,
    setText: (value, cursorOffset, pasted = []) => {
      pastedText.length = 0;
      pastedText.push(...pasted.map((entry) => ({ ...entry })));
      input?.setText(value);
      if (input && cursorOffset !== undefined) input.cursorOffset = Math.max(0, Math.min(value.length, cursorOffset));
    },
    getPastedText: () => pastedText.map((entry) => ({ ...entry })),
    expandText: (value) => expandPastedText(value),
    insertText: (value) => input?.insertText(value),
    isFocused: () => input?.focused ?? false,
  };

  createEffect(() => {
    const value = props.value;
    if (input && value !== undefined) {
      if (input.plainText !== value) input.setText(value);
      if (!value) pastedText.length = 0;
    }
    recordTuiTestState("composer-props", { textareaId: String(input?.id ?? ""), valueLength: value?.length ?? 0, cursor: input?.cursorOffset ?? 0 });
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
    if (submitTimer !== undefined) clearTimeout(submitTimer);
    if (imeSubmitTimer !== undefined) clearTimeout(imeSubmitTimer);
    props.onReady?.(undefined);
  });

  return (
    <box
      width={props.width}
      height={Math.max(3, props.height)}
      borderStyle="rounded"
      borderColor={props.borderColor}
      paddingLeft={1}
      paddingRight={1}
      flexDirection="column"
    >
      <textarea
        width={Math.max(1, props.width - 4)}
        height={Math.max(1, props.height - 2)}
        minHeight={1}
        maxHeight={Math.max(1, props.height - 2)}
        placeholder={props.placeholder ?? "Ask CodeAgent to build, fix or explain… (@ files, / commands, /image)"}
        placeholderColor={props.colors.dim}
        textColor={props.colors.text}
        focusedTextColor={props.colors.text}
        onContentChange={() => {
          recordTuiTestState("composer-change", {
            length: input?.plainText.length ?? 0,
            cursor: input?.cursorOffset ?? 0,
            width: input?.width ?? 0,
            height: input?.height ?? 0,
            focused: input?.focused ?? false,
          });
          props.onChange?.(input?.plainText ?? "", input?.cursorOffset ?? 0);
        }}
        keyBindings={[
          { name: "return", action: "submit" },
          { name: "return", shift: true, action: "newline" },
          { name: "kpenter", action: "submit" },
          { name: "kpenter", shift: true, action: "newline" },
        ]}
        onPaste={(event: PasteEvent) => {
          if (props.disabled) {
            event.preventDefault();
            return;
          }
          if (event.bytes.byteLength === 0) {
            // OpenCode handles empty bracketed paste as an image/text clipboard
            // request (some terminals send no bytes for image-only clipboard data).
            event.preventDefault();
            void clipboard.read().then((content) => {
              if (!content || disposed || props.disabled) return;
              if (content.mime === "text/plain") {
                insertPastedText(content.data);
                return;
              }
              props.onClipboardPaste?.(content);
            }).catch((error: unknown) => props.onPasteError?.(error));
            return;
          }
          // Match OpenCode's paste boundary: normalize terminal-specific
          // CRLF/CR sequences before inserting text into the prompt buffer.
          const text = normalizePromptPaste(event.bytes);
          if (!input || text.length === 0) return;
          event.preventDefault();
          insertPastedText(text);
        }}
        onKeyDown={(event: KeyEvent) => {
          // OpenTUI may clear its textarea before onSubmit runs. Capture the
          // committed value at keydown so controlled slash commands survive.
          if (!event.shift && (event.name === "return" || event.name === "kpenter")) {
            submitValue = input?.plainText || props.value || "";
            recordTuiTestState("composer-submit-keydown", {
              key: event.name,
              length: submitValue.length,
            });
          }
          if (event.name === "escape" && props.onInterrupt) {
            event.preventDefault();
            props.onInterrupt();
            return;
          }
          if (props.disabled) event.preventDefault();
        }}
        onSubmit={() => {
          if (props.disabled) return;
          // Match OpenCode's IME boundary: defer twice so the terminal has
          // committed the final composed character before reading plainText.
          // Keep the event-time value as a fallback because some OpenTUI versions
          // clear the textarea immediately after dispatching submit.
          const eventValue = input?.plainText || submitValue || props.value || "";
          if (submitTimer !== undefined) clearTimeout(submitTimer);
          if (imeSubmitTimer !== undefined) clearTimeout(imeSubmitTimer);
          submitTimer = setTimeout(() => {
            submitTimer = undefined;
            const afterFirstDeferral = input?.plainText || props.value || "";
            imeSubmitTimer = setTimeout(() => {
              imeSubmitTimer = undefined;
              if (disposed || props.disabled) return;
              const committedValue = input?.plainText || props.value || "";
              const visibleValue = committedValue || afterFirstDeferral || eventValue;
              recordTuiTestState("composer-submit", {
                length: visibleValue.length,
                inputLength: input?.plainText.length ?? 0,
                controlledLength: props.value?.length ?? 0,
                capturedLength: submitValue?.length ?? 0,
              });
              props.onSubmit?.(expandPastedText(visibleValue), visibleValue, pastedText.map((entry) => ({ ...entry })));
              submitValue = undefined;
            }, 0);
          }, 0);
        }}
        ref={(renderable: TextareaRenderable) => {
          input = renderable;
          Object.assign(renderable, {
            getClipboardText: (text: string) => expandPastedText(text),
          });
          const value = props.value ?? "";
          if (renderable.plainText !== value) renderable.setText(value);
          recordTuiTestState("textarea-mounted", { id: String(renderable.id ?? ""), width: renderable.width, height: renderable.height });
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
      <box
        position="absolute"
        top={-(Math.min(props.completionItems?.length ?? 0, 5) + 1)}
        left={0}
        width={Math.max(1, props.width)}
        zIndex={100}
      >
        <CompletionList
          items={props.completionItems ?? []}
          selectedIndex={props.selectedCompletionIndex ?? -1}
          colors={props.colors}
          onSelect={(index) => props.onCompletionSelect?.(index)}
        />
      </box>
    </box>
  );
}
