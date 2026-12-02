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

export type OpenTuiKeyEvent = {
  name: string;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
  option: boolean;
  super?: boolean;
  hyper?: boolean;
};

/** Normalize OpenTUI keyboard events for CodeAgent's OpenCode-style keybind layer. */
export function mapInputKey(event: OpenTuiKeyEvent): InputKey {
  const name = event.name.toLowerCase();
  return {
    ctrl: event.ctrl,
    alt: event.option,
    meta: event.meta,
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
