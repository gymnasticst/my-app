export type KeyModifiers = {
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  super?: boolean;
  return?: boolean; escape?: boolean; tab?: boolean; backspace?: boolean; delete?: boolean;
  upArrow?: boolean; downArrow?: boolean; leftArrow?: boolean; rightArrow?: boolean;
  pageUp?: boolean; pageDown?: boolean; home?: boolean; end?: boolean;
};

export type KeybindConfig = Record<string, string | boolean | undefined>;

export const DEFAULT_LEADER = "ctrl+x";

export function keybindLeaderMatches(config: KeybindConfig | undefined, typed: string, key: KeyModifiers): boolean {
  const leader = config?.leader;
  if (leader === false || leader === "none") return false;
  const value = typeof leader === "string" ? leader : DEFAULT_LEADER;
  return value.split(",").some((stroke) => matchesStroke(stroke, typed, key));
}

export const KEYBIND_DEFAULTS: Record<string, string> = {
  "command.palette.show": "ctrl+p",
  "session.new": "ctrl+n",
  "session.list": "ctrl+o",
  "model.list": "ctrl+k",
  "agent.list": "ctrl+a",
  "theme.switch": "ctrl+t",
  "opencode.settings": "ctrl+,",
  "session.toggle.tool_output": "ctrl+e",
  "session.toggle.reasoning": "ctrl+r",
  "session.tab.close": "ctrl+w",
  "session.page.up": "pageup",
  "session.page.down": "pagedown",
  "session.interrupt": "escape",
  "agent.cycle": "tab",
  "agent.cycle.reverse": "shift+tab",
  "app.exit": "ctrl+c,ctrl+d",
};

const KEY_ALIASES: Record<string, string> = {
  esc: "escape",
  return: "enter",
  " ": "space",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
};

function normalizeKey(value: string): string {
  const key = value.trim().toLowerCase();
  return KEY_ALIASES[key] ?? key;
}

function matchesStroke(stroke: string, typed: string, key: KeyModifiers): boolean {
  const parts = stroke.split("+").map(normalizeKey).filter(Boolean);
  const name = parts.pop() ?? "";
  const modifiers = new Set(parts);
  const ctrl = modifiers.has("ctrl") || modifiers.has("control");
  const shift = modifiers.has("shift");
  const alt = modifiers.has("alt") || modifiers.has("option");
  const meta = modifiers.has("meta") || modifiers.has("cmd") || modifiers.has("super");
  if (Boolean(key.ctrl) !== ctrl || Boolean(key.shift) !== shift ||
      Boolean(key.alt) !== alt || Boolean(key.meta || key.super) !== meta) return false;

  const typedKey = normalizeKey(typed);
  const namedKey = name === "enter" ? Boolean(key.return) :
    name === "escape" ? Boolean(key.escape) :
    name === "tab" ? Boolean(key.tab) :
    name === "backspace" ? Boolean(key.backspace) :
    name === "delete" ? Boolean(key.delete) :
    name === "up" ? Boolean(key.upArrow) :
    name === "down" ? Boolean(key.downArrow) :
    name === "left" ? Boolean(key.leftArrow) :
    name === "right" ? Boolean(key.rightArrow) :
    name === "pageup" ? Boolean(key.pageUp) :
    name === "pagedown" ? Boolean(key.pageDown) :
    name === "home" ? Boolean(key.home) :
    name === "end" ? Boolean(key.end) :
    name === "space" ? typed === " " :
    false;
  if (["enter","escape","tab","backspace","delete","up","down","left","right","pageup","pagedown","home","end","space"].includes(name)) {
    return namedKey;
  }
  return typedKey === name;
}

/** Resolve a user override, including comma-separated alternatives and explicit disabling. */
export function keybindMatches(
  config: KeybindConfig | undefined,
  id: string,
  typed: string,
  key: KeyModifiers,
  leaderPending = false,
): boolean {
  const configured = config?.[id];
  const value = configured === undefined ? KEYBIND_DEFAULTS[id] : configured;
  if (value === false || value === "none" || typeof value !== "string") return false;
  return value.split(",").some((stroke) => {
    const leaderSequence = stroke.trim().toLowerCase().startsWith("<leader>");
    if (leaderSequence && !leaderPending) return false;
    if (!leaderSequence && leaderPending) return false;
    const resolved = leaderSequence ? stroke.trim().slice("<leader>".length) : stroke;
    return matchesStroke(resolved, typed, key);
  });
}

export function keybindLabel(config: KeybindConfig | undefined, id: string): string {
  const value = config?.[id] === undefined ? KEYBIND_DEFAULTS[id] : config[id];
  if (value === false || value === "none") return "disabled";
  return typeof value === "string" ? value : "unassigned";
}
