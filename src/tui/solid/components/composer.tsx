/** @jsxImportSource @opentui/solid */
import { TextareaRenderable, type KeyEvent } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import { recordTuiTestState } from "../../test-state.js";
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
  width: number;
  height: number;
  borderColor: string;
  colors: ThemeColors;
  value?: string | (() => string | undefined);
  disabled?: boolean;
  placeholder?: string;
  onChange?: (value: string, cursorOffset?: number) => void;
  onSubmit?: (value: string) => void;
  onInterrupt?: () => void;
  onReady?: (handle: PromptComposerHandle | undefined) => void;
}) {
  const renderer = useRenderer();
  let input: TextareaRenderable | undefined;
  let disposed = false;
  let timerProbeScheduled = false;
  const getValue = () => {
    const value = typeof props.value === "function" ? props.value() : props.value;
    return value ?? "";
  };

  const handle: PromptComposerHandle = {
    focus: () => input?.focus(),
    blur: () => input?.blur(),
    clear: () => {
      input?.setText("");
      props.onChange?.("");
    },
    getText: () => input?.plainText ?? getValue(),
    getCursorOffset: () => input?.cursorOffset ?? 0,
    setText: (value, cursorOffset) => {
      input?.setText(value);
      if (input && cursorOffset !== undefined) input.cursorOffset = Math.max(0, Math.min(value.length, cursorOffset));
    },
    isFocused: () => input?.focused ?? false,
  }
  const syncEditorViewport = (renderable = input) => {
    if (!renderable || renderable.isDestroyed) return;
    const width = Math.max(1, Math.trunc(renderable.width));
    const height = Math.max(1, Math.trunc(renderable.height));
    const viewport = renderable.editorView.getViewport();
    if (viewport.width !== width || viewport.height !== height) {
      renderable.editorView.setViewportSize(width, height);
      renderer.intermediateRender();
    }
  };

  createEffect(() => {
    const value = getValue();
    recordTuiTestState("composer-props", { textareaId: String(input?.id ?? ""), valueLength: value.length, cursor: input?.cursorOffset ?? 0 });
    if (input && input.plainText !== value) input.setText(value);
    syncEditorViewport(input);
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
    recordTuiTestState("textarea-unmounted", { id: String(input?.id ?? "") });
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
            containerWidth: props.width,
            containerHeight: props.height,
            x: input?.x ?? 0,
            y: input?.y ?? 0,
            width: input?.width ?? 0,
            height: input?.height ?? 0,
            focused: input?.focused ?? false,
            viewportWidth: input?.editorView.getViewport().width ?? 0,
            viewportHeight: input?.editorView.getViewport().height ?? 0,
            frameId: renderer.frameId,
            rendererRunning: renderer.getSchedulerState().isRunning,
            rendererIsRendering: renderer.getSchedulerState().isRendering,
            currentControlState: renderer.currentControlState,
            rendererDestroyed: renderer.isDestroyed,
            nativeSessionError: String((renderer as unknown as { nativeSession?: { error?: unknown } }).nativeSession?.error ?? ""),
            nativeSessionDisposed: (renderer as unknown as { nativeSession?: { disposed?: boolean } }).nativeSession?.disposed ?? false,
            clockType: (renderer as any).clock?.constructor?.name ?? "unknown",
            clockNow: (renderer as any).clock?.now?.() ?? -1,
            lastFrameTime: (renderer as any).lastTime ?? -1,
            nextFrameDelay: (renderer as any).nextFrameDelay?.() ?? -1,
            timeoutDelay: (renderer as any).renderTimeout?._idleTimeout ?? -1,
            rendererHasScheduledRender: renderer.getSchedulerState().hasScheduledRender,
            outputIdleRenderScheduled: (renderer as any).outputIdleRenderScheduled ?? false,
            ordinaryFrameWaitingForOutput: (renderer as any).ordinaryFrameWaitingForOutput ?? false,
            nativeSessionBlocked: (renderer as any).nativeSession?.blocked ?? false,
            nativeSessionOutputPending: Boolean((renderer as any).nativeSession?.output),
            nativeSessionIdleWaiting: Boolean((renderer as any).nativeSession?.idleWait),
            controlState: renderer.controlState,
            renderTimeoutPending: Boolean((renderer as any).renderTimeout),
            cancelReadyFramePending: Boolean((renderer as any).cancelReadyFrame),
            immediateRerenderRequested: Boolean((renderer as any).immediateRerenderRequested),
            nativeTerminalTransitionPending: Boolean((renderer as any).nativeTerminalTransition),
            nativeResizeWaitPending: Boolean((renderer as any).nativeResizeWait),
            pendingNativeResize: Boolean((renderer as any).pendingNativeResize),
          });
          props.onChange?.(input?.plainText ?? "", input?.cursorOffset ?? 0);
          if (!timerProbeScheduled) {
            timerProbeScheduled = true;
            setTimeout(() => recordTuiTestState("child-timer-fired"), 100);
          }
          syncEditorViewport(input);
          renderer.intermediateRender();
          const scheduler = renderer.getSchedulerState();
          const rendererInternals = renderer as any;
          const clock = rendererInternals.clock;
          recordTuiTestState("renderer-clock", {
            nodeEnv: process.env.NODE_ENV ?? "undefined",
            clockType: clock?.constructor?.name ?? "unknown",
            clockNow: clock?.now?.() ?? -1,
            lastFrameTime: rendererInternals.lastTime ?? -1,
            nextFrameDelay: rendererInternals.nextFrameDelay?.() ?? -1,
            timeoutDelay: rendererInternals.renderTimeout?._idleTimeout ?? -1,
            canRender: rendererInternals.canRender ?? false,
            controlState: renderer.currentControlState,
          });
          recordTuiTestState("renderer-scheduler", {
            frameId: renderer.frameId,
            isRunning: scheduler.isRunning,
            isRendering: scheduler.isRendering,
            hasScheduledRender: scheduler.hasScheduledRender,
          });
          queueMicrotask(() => {
            recordTuiTestState("composer-settled", {
              length: input?.plainText.length ?? 0,
              cursor: input?.cursorOffset ?? 0,
              width: input?.width ?? 0,
              height: input?.height ?? 0,
              frameId: renderer.frameId,
              rendererRunning: renderer.getSchedulerState().isRunning,
              rendererIsRendering: renderer.getSchedulerState().isRendering,
              rendererHasScheduledRender: renderer.getSchedulerState().hasScheduledRender,
              outputIdleRenderScheduled: (renderer as any).outputIdleRenderScheduled ?? false,
              ordinaryFrameWaitingForOutput: (renderer as any).ordinaryFrameWaitingForOutput ?? false,
              nativeSessionBlocked: (renderer as any).nativeSession?.blocked ?? false,
              nativeSessionOutputPending: Boolean((renderer as any).nativeSession?.output),
              nativeSessionIdleWaiting: Boolean((renderer as any).nativeSession?.idleWait),
              controlState: renderer.controlState,
              renderTimeoutPending: Boolean((renderer as any).renderTimeout),
              cancelReadyFramePending: Boolean((renderer as any).cancelReadyFrame),
              immediateRerenderRequested: Boolean((renderer as any).immediateRerenderRequested),
              nativeTerminalTransitionPending: Boolean((renderer as any).nativeTerminalTransition),
              nativeResizeWaitPending: Boolean((renderer as any).nativeResizeWait),
              pendingNativeResize: Boolean((renderer as any).pendingNativeResize),
            });
          });
        }}
        onKeyDown={(event: KeyEvent) => {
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
          const value = getValue();
          if (renderable.plainText !== value) renderable.setText(value);
          recordTuiTestState("textarea-mounted", { id: String(renderable.id ?? ""), width: renderable.width, height: renderable.height });
          syncEditorViewport(renderable);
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
