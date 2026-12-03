type FocusableSelectionTarget = {
  hasSelection?: () => boolean;
  getClipboardText?: (text: string) => string;
};

export interface SelectionRenderer {
  getSelection(): {
    getSelectedText(): string;
    selectedRenderables: FocusableSelectionTarget[];
    isStart: boolean;
    behavior: string;
  } | null;
  clearSelection(): void;
  currentFocusedRenderable?: FocusableSelectionTarget | null;
  currentFocusedEditor?: FocusableSelectionTarget | null;
}

export interface SelectionKeyEvent {
  ctrl?: boolean;
  baseCode?: number;
  name: string;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface SelectionClipboard {
  write(text: string): Promise<void>;
}

export interface SelectionFeedback {
  copied(): void;
  failed(error: unknown): void;
}

export function copySelection(
  renderer: SelectionRenderer,
  clipboard: SelectionClipboard,
  feedback: SelectionFeedback,
): boolean {
  const selection = renderer.getSelection();
  if (!selection || (selection.isStart && selection.behavior === "cell")) return false;

  const text = selection.getSelectedText();
  if (!text) return false;

  const focus = renderer.currentFocusedRenderable;
  const value = focus?.getClipboardText && selection.selectedRenderables.includes(focus)
    ? focus.getClipboardText(text)
    : text;

  void clipboard.write(value).then(feedback.copied).catch(feedback.failed);
  return true;
}

/** Mirrors OpenCode's selection-first keyboard handling before application keybinds. */
export function handleSelectionKey(
  renderer: SelectionRenderer,
  event: SelectionKeyEvent,
  clipboard: SelectionClipboard,
  feedback: SelectionFeedback,
): boolean {
  const selection = renderer.getSelection();
  if (!selection) return false;

  const focus = renderer.currentFocusedEditor;
  const editing = Boolean(focus?.hasSelection?.() && selection.selectedRenderables.includes(focus));

  // Kitty can report a non-Latin key name with a Latin base-layout C.
  if (event.ctrl && (event.name === "c" || event.baseCode === 99 || event.baseCode === 67)) {
    if (!editing && copySelection(renderer, clipboard, feedback)) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    renderer.clearSelection();
    return false;
  }

  if (event.name === "escape") {
    const text = selection.isStart && selection.behavior === "cell" ? "" : selection.getSelectedText();
    renderer.clearSelection();
    if (!text) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  if (editing) return false;
  renderer.clearSelection();
  return false;
}
