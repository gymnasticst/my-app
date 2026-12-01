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
      id: "updates.check",
      category: "Updates",
      title: "Check for updates",
      description: "Check GitHub for new CodeAgent versions at startup (cached for 24 hours).",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["update", "version", "release", "github"],
    },
    {
      id: "theme",
      category: "Appearance",
      title: "Theme",
      description: "Color theme used across the CodeAgent terminal interface.",
      values: THEMES.map((theme) => theme.name),
      labels: THEMES.map((theme) => theme.label),
      defaultValue: "codeagent",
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
      description: "Show tabs automatically when multiple sessions are open, always, or keep the tab bar hidden.",
      values: ["auto", "on", "off"],
      defaultValue: "auto",
      keywords: ["sessions", "tab bar"],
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
      description: "Set the terminal window title to the active CodeAgent session and project.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["terminal tab", "title"],
    },
    {
      id: "session.sidebar",
      category: "Session",
      title: "Sidebar",
      description: "Show the session sidebar when the terminal has room, or keep it hidden.",
      values: ["auto", "hide"],
      defaultValue: "auto",
      keywords: ["panel", "side panel"],
    },
    {
      id: "session.scrollbar",
      category: "Session",
      title: "Scrollbar",
      description: "Show a scrollbar beside the conversation transcript.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["scroll bar", "navigation"],
    },
    {
      id: "session.grouping",
      category: "Session",
      title: "Tool grouping",
      description: "Group related tool activity or show every operation separately.",
      values: ["auto", "none"],
      defaultValue: "auto",
      keywords: ["transcript", "messages", "tools"],
    },
    {
      id: "session.verbosity",
      category: "Session",
      title: "Verbosity",
      description: "Choose how much tool activity is shown in the conversation.",
      values: ["low", "medium", "high"],
      defaultValue: "medium",
      keywords: ["detail", "activity", "transcript"],
    },
    {
      id: "session.image_preview",
      category: "Session",
      title: "Transcript images",
      description: "Show image attachment previews in the conversation when available.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["attachments", "images"],
    },
    {
      id: "session.tps",
      category: "Session",
      title: "Tokens per second",
      description: "Show output throughput in assistant message footers when usage data is available.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["throughput", "speed"],
    },
    {
      id: "session.markdown",
      category: "Session",
      title: "Markdown",
      description: "Render Markdown formatting or show source syntax markers.",
      values: ["rendered", "source"],
      defaultValue: "rendered",
      keywords: ["syntax", "rendering"],
    },
    {
      id: "session.new_location",
      category: "Session",
      title: "New session location",
      description: "Start new sessions in the launch directory or inherit the active session directory.",
      values: ["launch", "inherit"],
      defaultValue: "launch",
      keywords: ["directory", "working directory"],
    },
    {
      id: "session.permissions",
      category: "Session",
      title: "Permission requests",
      description: "Ask before tool actions or automatically accept permission requests. Auto-accept is less safe.",
      values: ["prompt", "autoaccept"],
      labels: ["Ask before actions", "Auto-accept actions"],
      defaultValue: "prompt",
      keywords: ["approve", "permissions", "safety"],
    },
    {
      id: "tabs.scope",
      category: "Tabs",
      title: "Tab scope",
      description: "Keep the tab list local to this project or share it across projects.",
      values: ["cwd", "global"],
      labels: ["Current project", "All projects"],
      defaultValue: "cwd",
      keywords: ["session list", "project"],
    },
    {
      id: "tabs.layout",
      category: "Tabs",
      title: "Tab layout",
      description: "Arrange session tabs horizontally or in a vertical rail.",
      values: ["horizontal", "vertical"],
      defaultValue: "horizontal",
      keywords: ["sidebar", "orientation"],
    },
    {
      id: "tabs.indicators",
      category: "Tabs",
      title: "Tab indicators",
      description: "Show activity status indicators or tab numbers.",
      values: ["status", "numbers"],
      defaultValue: "status",
      keywords: ["status icons", "tab numbers"],
    },
    {
      id: "leader.timeout",
      category: "Input",
      title: "Leader key timeout",
      description: "Time in milliseconds to wait for the next key after pressing the leader shortcut.",
      values: ["500", "750", "1000", "1250", "1500", "2000", "3000", "5000"],
      defaultValue: "1000",
      keywords: ["keybindings", "leader", "sequence", "shortcut", "delay"],
    },
    {
      id: "tui.scrollStep",
      category: "Input",
      title: "Scroll step",
      description: "Number of transcript lines moved by page and half-page scroll commands.",
      values: ["4", "8", "12", "16", "24", "32"],
      defaultValue: "12",
      keywords: ["scrolling", "navigation"],
    },
    {
      id: "tui.mouse",
      category: "Input",
      title: "Mouse",
      description: "Enable mouse input where supported by the terminal renderer.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["mouse capture"],
    },
    {
      id: "diffs.style",
      category: "Diffs",
      title: "Diff style",
      description: "Choose full unified diffs or compact mode that hides unchanged context lines.",
      values: ["unified", "compact"],
      defaultValue: "unified",
      keywords: ["patch", "changes", "review"],
    },
    {
      id: "diffs.wrap",
      category: "Diffs",
      title: "Wrap diff lines",
      description: "Wrap long diff lines to the terminal width or keep them on one line.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["word wrap", "line width"],
    },
    {
      id: "prompt.editor",
      category: "Input",
      title: "External editor",
      description: "Allow opening the current prompt in VISUAL or EDITOR.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["nvim", "vim", "editor"],
    },
    {
      id: "prompt.paste",
      category: "Input",
      title: "Large pastes",
      description: "Compact long pasted text or insert the full contents into the prompt.",
      values: ["compact", "full"],
      defaultValue: "compact",
      keywords: ["clipboard", "paste"],
    },
    {
      id: "prompt.image_preview",
      category: "Input",
      title: "Image previews",
      description: "Show image attachment labels and previews in the prompt area.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["attachments", "images"],
    },
    {
      id: "attention.notifications",
      category: "Alerts",
      title: "Notifications",
      description: "Notify when a session needs attention. Requires terminal notification support.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["system notification", "alerts"],
    },
    {
      id: "attention.volume",
      category: "Alerts",
      title: "Volume",
      description: "Volume used by terminal alert sounds.",
      values: ["0", "0.25", "0.5", "0.75", "1"],
      defaultValue: "0.5",
      keywords: ["sound volume", "audio"],
    },
    {
      id: "highlights",
      category: "Alerts",
      title: "Release highlights",
      description: "Show release highlights after an application update.",
      values: ["on", "off"],
      defaultValue: "on",
      keywords: ["changelog", "what is new"],
    },
    {
      id: "terminal.copy",
      category: "Terminal",
      title: "Copy behavior",
      description: "Copy selected text automatically or only when explicitly requested.",
      values: ["manual", "select"],
      defaultValue: "manual",
      keywords: ["clipboard", "selection"],
    },
    {
      id: "debug.devtools",
      category: "Debug",
      title: "Developer tools",
      description: "Show diagnostic and developer information in the interface.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["debug", "diagnostics"],
    },
    {
      id: "sandbox.enabled",
      category: "Security",
      title: "Shell sandbox",
      description: "Run Bash tools inside an OS sandbox. Requires bubblewrap on Linux or Seatbelt on macOS.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["bubblewrap", "seatbelt", "isolation"],
    },
    {
      id: "sandbox.network",
      category: "Security",
      title: "Sandbox network",
      description: "Allow network access from sandboxed shell commands. Disabled by default.",
      values: ["on", "off"],
      defaultValue: "off",
      keywords: ["network", "internet"],
    },
    {
      id: "permission.bash",
      category: "Permissions",
      title: "Shell commands",
      description: "Default policy for shell commands; pattern-specific rules can override this value.",
      values: ["ask", "allow", "deny"],
      defaultValue: "ask",
      keywords: ["terminal", "execute"],
    },
    {
      id: "permission.edit",
      category: "Permissions",
      title: "File edits",
      description: "Default policy for modifying project files.",
      values: ["allow", "ask", "deny"],
      defaultValue: "allow",
      keywords: ["write", "modify"],
    },
    {
      id: "permission.read",
      category: "Permissions",
      title: "File reads",
      description: "Default policy for reading project files.",
      values: ["allow", "ask", "deny"],
      defaultValue: "allow",
      keywords: ["read files"],
    },
    {
      id: "permission.webfetch",
      category: "Permissions",
      title: "Web requests",
      description: "Default policy for fetching external URLs.",
      values: ["ask", "allow", "deny"],
      defaultValue: "ask",
      keywords: ["fetch", "internet"],
    },
    {
      id: "permission.mcp",
      category: "Permissions",
      title: "MCP tools",
      description: "Default policy for external MCP tool calls.",
      values: ["ask", "allow", "deny"],
      defaultValue: "ask",
      keywords: ["mcp", "extensions"],
    },
    {
      id: "permission.external_directory",
      category: "Permissions",
      title: "External paths",
      description: "Default policy for reading or writing outside the current project.",
      values: ["ask", "allow", "deny"],
      defaultValue: "ask",
      keywords: ["filesystem", "outside project"],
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
  if (typeof value === "number") return String(value);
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
  target[last] = setting.values.length === 2 && setting.values.includes("on") && setting.values.includes("off")
    ? value === "on"
    : ["tui.scrollStep", "attention.volume", "leader.timeout"].includes(setting.id)
      ? Number(value)
      : value;
  return next;
}

export function settingLabel(setting: UiSetting, value: string): string {
  const index = setting.values.indexOf(value);
  return setting.labels?.[index] ?? value;
}

export function settingCategory(id: string): string {
  if (id.startsWith("keybind:")) return "Keybinds";
  return uiSettings().find((setting) => setting.id === id)?.category ?? "Other";
}

export function cycleSetting(setting: UiSetting, current: string, direction: number): string {
  const index = Math.max(0, setting.values.indexOf(current));
  return setting.values[(index + direction + setting.values.length) % setting.values.length] ?? setting.defaultValue;
}
