import { THEMES } from "./themes.js";

export interface UiSetting {
  id: string;
  category: string;
  title: string;
  description: string;
  values: string[];
  labels?: string[];
  defaultValue: string;
  keywords?: string[];
}

export function uiSettings(): UiSetting[] {
  return [
    {
      id: "theme",
      category: "Appearance",
      title: "Theme",
      description: "Color theme used across the Ferro terminal interface.",
      values: THEMES.map((theme) => theme.name),
      labels: THEMES.map((theme) => theme.label),
      defaultValue: "ferro",
      keywords: ["colors", "color scheme", "appearance"],
    },
    {
      id: "animations",
      category: "Appearance",
      title: "Animations",
      description: "Enable animated spinners and status transitions.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["motion", "spinner", "effects"],
    },
    {
      id: "session.thinking",
      category: "Session",
      title: "Thinking",
      description: "Show or hide model reasoning blocks in the transcript.",
      values: ["show", "hide"],
      defaultValue: "show",
      keywords: ["reasoning", "chain of thought"],
    },
    {
      id: "session.tool_output",
      category: "Session",
      title: "Tool output",
      description: "Show compact tool summaries or expand full command output by default.",
      values: ["compact", "full"],
      defaultValue: "compact",
      keywords: ["bash", "terminal", "verbosity"],
    },
    {
      id: "session.submit_scroll",
      category: "Session",
      title: "Scroll on send",
      description: "Jump to the latest message when sending a prompt or preserve the current transcript position.",
      values: ["bottom", "keep"],
      labels: ["Jump to latest", "Keep position"],
      defaultValue: "bottom",
      keywords: ["scroll", "submit", "transcript"],
    },
    {
      id: "tabs.mode",
      category: "Tabs",
      title: "Session tabs",
      description: "Show or hide the tab rail. Session switching remains available from the session picker.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["sessions", "tab bar"],
    },
    {
      id: "prompt.image_preview",
      category: "Input",
      title: "Image attachment labels",
      description: "Show attached image names in the status line before sending a prompt.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["images", "attachments", "preview"],
    },
    {
      id: "attention.sound",
      category: "Alerts",
      title: "Completion sound",
      description: "Ring the terminal bell when an agent run finishes.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["notification", "audio", "bell"],
    },
    {
      id: "terminal.title",
      category: "Terminal",
      title: "Window title",
      description: "Set the terminal window title to the active Ferro session and project.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["terminal tab", "title"],
    },
  ];
}

function nestedValue(source: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((value, part) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    return (value as Record<string, unknown>)[part];
  }, source);
}

export function settingValue(source: Record<string, unknown>, setting: UiSetting): string {
  const value = nestedValue(source, setting.id);
  if (setting.id === "theme" && typeof value !== "string") {
    const legacy = source.theme;
    if (typeof legacy === "string") return legacy;
  }
  if (typeof value === "boolean") return value ? "on" : "off";
  return typeof value === "string" && setting.values.includes(value) ? value : setting.defaultValue;
}

export function updateSetting(
  source: Record<string, unknown>,
  setting: UiSetting,
  value: string,
): Record<string, unknown> {
  if (!setting.values.includes(value)) throw new Error("Unsupported setting value: " + value);
  const next = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
  const keys = setting.id.split(".");
  let target = next;
  for (const key of keys.slice(0, -1)) {
    const current = target[key];
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      target[key] = {};
    }
    target = target[key] as Record<string, unknown>;
  }
  const last = keys[keys.length - 1]!;
  target[last] = setting.values.includes("on") && setting.values.includes("off")
    ? value === "on"
    : value;
  return next;
}

export function settingLabel(setting: UiSetting, value: string): string {
  const index = setting.values.indexOf(value);
  return setting.labels?.[index] ?? value;
}

export function cycleSetting(setting: UiSetting, current: string, direction: number): string {
  const index = Math.max(0, setting.values.indexOf(current));
  return setting.values[(index + direction + setting.values.length) % setting.values.length] ?? setting.defaultValue;
}
