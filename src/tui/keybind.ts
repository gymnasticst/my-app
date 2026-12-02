export type KeyModifiers = {
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  super?: boolean;
  hyper?: boolean;
  return?: boolean; escape?: boolean; tab?: boolean; backspace?: boolean; delete?: boolean;
  upArrow?: boolean; downArrow?: boolean; leftArrow?: boolean; rightArrow?: boolean;
  pageUp?: boolean; pageDown?: boolean; home?: boolean; end?: boolean;
};

export type KeyStrokeConfig = {
  name: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  super?: boolean;
  hyper?: boolean;
};

export type KeybindDescriptor = {
  key: string | KeyStrokeConfig;
  event?: "press" | "release";
  preventDefault?: boolean;
  fallthrough?: boolean;
};

export type KeybindValue = string | boolean | KeyStrokeConfig | KeybindDescriptor | Array<string | KeyStrokeConfig | KeybindDescriptor>;
export type KeybindConfig = Record<string, KeybindValue | undefined>;

export const DEFAULT_LEADER = "ctrl+x";

export function keybindLeaderMatches(config: KeybindConfig | undefined, typed: string, key: KeyModifiers): boolean {
  const leader = config?.leader;
  if (leader === false || leader === "none") return false;
  const value = typeof leader === "string" ? leader : DEFAULT_LEADER;
  return value.split(",").some((stroke) => matchesStroke(stroke, typed, key));
}

export const KEYBIND_DEFAULTS: Record<string, string> = {
  "command.palette.show": "ctrl+p",
  "provider.list": "ctrl+shift+p",
  "editor.open": "<leader>e",
  "session.timeline": "<leader>g",
  "session.find": "ctrl+f",
  "session.fork": "<leader>f",
  "session.find.next": "ctrl+g",
  "session.find.previous": "ctrl+shift+g",
  "session.export": "<leader>x",
  "session.undo": "<leader>u",
  "session.redo": "<leader>r",
  "open.menu": "ctrl+o",
  "session.new": "ctrl+n,<leader>n",
  "session.list": "<leader>l",
  "model.list": "ctrl+k,<leader>m",
  "agent.list": "ctrl+g,<leader>a",
  "theme.switch": "ctrl+t,<leader>t",
  "settings.open": "ctrl+comma",
  "session.toggle.tool_output": "ctrl+e",
  "session.toggle.reasoning": "ctrl+r",
  "session.tab.close": "ctrl+w,<leader>w",
  "session.tab.next": "ctrl+tab,alt+down",
  "session.tab.previous": "ctrl+shift+tab,alt+up",
  "session.tab.reopen": "ctrl+shift+t",
  "session.tab.select.1": "<leader>1,ctrl+1",
  "session.tab.select.2": "<leader>2,ctrl+2",
  "session.tab.select.3": "<leader>3,ctrl+3",
  "session.tab.select.4": "<leader>4,ctrl+4",
  "session.tab.select.5": "<leader>5,ctrl+5",
  "session.tab.select.6": "<leader>6,ctrl+6",
  "session.tab.select.7": "<leader>7,ctrl+7",
  "session.tab.select.8": "<leader>8,ctrl+8",
  "session.tab.select.9": "<leader>9,ctrl+9",
  "session.tab.select.10": "<leader>0,ctrl+0",
  "prompt.queue": "<leader>enter",
  "prompt.shell.toggle": "!",
  "prompt.history.previous": "alt+up",
  "prompt.history.next": "alt+down",
  "session.page.up": "pageup",
  "session.page.down": "pagedown",
  "session.interrupt": "escape",
  "agent.cycle": "tab",
  "agent.cycle.reverse": "shift+tab",
  "app.exit": "ctrl+c,ctrl+d,<leader>q",
};

const KEY_ALIASES: Record<string, string> = {
  esc: "escape",
  return: "enter",
  " ": "space",
  comma: ",",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
};

function normalizeKey(value: string): string {
  const key = value.trim().toLowerCase();
  return KEY_ALIASES[key] ?? key;
}

function strokeFromObject(value: KeyStrokeConfig): string {
  return [
    value.ctrl ? "ctrl" : "",
    value.shift ? "shift" : "",
    value.alt ? "alt" : "",
    value.meta ? "meta" : "",
    value.super ? "super" : "",
    value.hyper ? "hyper" : "",
    value.name,
  ].filter(Boolean).join("+");
}

function matchesStroke(stroke: string, typed: string, key: KeyModifiers): boolean {
  const parts = stroke.split("+").map(normalizeKey).filter(Boolean);
  const name = parts.pop() ?? "";
  const modifiers = new Set(parts);
  const ctrl = modifiers.has("ctrl") || modifiers.has("control");
  const shift = modifiers.has("shift");
  const alt = modifiers.has("alt") || modifiers.has("option");
  const meta = modifiers.has("meta") || modifiers.has("cmd");
  const superKey = modifiers.has("super");
  const hyper = modifiers.has("hyper");
  if (Boolean(key.ctrl) !== ctrl || Boolean(key.shift) !== shift ||
      Boolean(key.alt) !== alt || Boolean(key.meta) !== meta ||
      Boolean(key.super) !== superKey || Boolean(key.hyper) !== hyper) return false;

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

type BindingItem = string | KeyStrokeConfig | KeybindDescriptor;

function isKeyStroke(value: unknown): value is KeyStrokeConfig {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
    typeof (value as KeyStrokeConfig).name === "string";
}

function isDescriptor(value: unknown): value is KeybindDescriptor {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    "key" in value;
}

function bindingItems(value: KeybindValue | undefined): BindingItem[] {
  if (value === undefined) return [];
  if (Array.isArray(value)) return value as BindingItem[];
  return [value as BindingItem];
}

function itemMatches(item: BindingItem, typed: string, key: KeyModifiers, leaderPending: boolean, eventType: "press" | "release" = "press"): boolean {
  if (!isDescriptor(item) && eventType === "release") return false;
  if (isDescriptor(item) && (item.event ?? "press") !== eventType) return false;
  const strokes = typeof item === "string"
    ? item.split(",")
    : [isKeyStroke(item) ? strokeFromObject(item) : typeof item.key === "string" ? item.key : strokeFromObject(item.key)];

  return strokes.some((stroke) => {
    if (!stroke) return false;
    const leaderSequence = stroke.trim().toLowerCase().startsWith("<leader>");
    if (leaderSequence && !leaderPending) return false;
    if (!leaderSequence && leaderPending) return false;
    const resolved = leaderSequence ? stroke.trim().slice("<leader>".length) : stroke;
    return matchesStroke(resolved, typed, key);
  });
}

/** Match OpenCode-compatible strings, arrays, key strokes and binding descriptors. */
export interface KeybindBehavior {
  preventDefault: boolean;
  fallthrough: boolean;
}

/** Return descriptor event policy for the alternative that matched this key. */
export function keybindBehavior(
  config: KeybindConfig | undefined,
  id: string,
  typed: string,
  key: KeyModifiers,
  leaderPending = false,
  eventType: "press" | "release" = "press",
): KeybindBehavior | undefined {
  const legacyId = id === "settings.open" ? "opencode.settings" : undefined;
  const configured = config?.[id] ?? (legacyId ? config?.[legacyId] : undefined);
  const value = configured === undefined ? KEYBIND_DEFAULTS[id] : configured;
  if (value === false || value === true || value === "none" || value === undefined) return undefined;
  for (const item of bindingItems(value)) {
    if (!itemMatches(item, typed, key, leaderPending, eventType)) continue;
    if (isDescriptor(item)) {
      return {
        preventDefault: item.preventDefault !== false,
        fallthrough: item.fallthrough === true,
      };
    }
    return { preventDefault: true, fallthrough: false };
  }
  return undefined;
}

export function keybindMatches(
  config: KeybindConfig | undefined,
  id: string,
  typed: string,
  key: KeyModifiers,
  leaderPending = false,
  eventType: "press" | "release" = "press",
): boolean {
  const legacyId = id === "settings.open" ? "opencode.settings" : undefined;
  const configured = config?.[id] ?? (legacyId ? config?.[legacyId] : undefined);
  const value = configured === undefined ? KEYBIND_DEFAULTS[id] : configured;
  if (value === false || value === true || value === "none" || value === undefined) return false;
  return bindingItems(value).some((item) => itemMatches(item, typed, key, leaderPending, eventType));
}

export function keybindLabel(config: KeybindConfig | undefined, id: string): string {
  const legacyId = id === "settings.open" ? "opencode.settings" : undefined;
  const configured = config?.[id] ?? (legacyId ? config?.[legacyId] : undefined);
  const value = configured === undefined ? KEYBIND_DEFAULTS[id] : configured;
  if (value === false || value === "none") return "disabled";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => typeof item === "string" ? item : JSON.stringify(item)).join(", ");
  if (isKeyStroke(value)) return strokeFromObject(value);
  if (isDescriptor(value)) return typeof value.key === "string" ? value.key : strokeFromObject(value.key);
  return "unassigned";
}
