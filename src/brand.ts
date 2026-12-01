/**
 * CodeAgent brand definition. Single source of truth for names, colours and the
 * terminal wordmark used by the CLI and TUI.
 */
export const BRAND = {
  name: "CodeAgent",
  upper: "CODEAGENT",
  command: "ca",
  tagline: "AI coding agent for the terminal",
  description: "CodeAgent is a terminal-native AI coding agent: it reads your project, edits files, runs commands and verifies its own work.",
  website: "https://ca.dev",
  configEnv: "CODEAGENT_CONFIG_DIR",
  dataEnv: "CODEAGENT_DATA_DIR",
  homeEnv: "CODEAGENT_HOME",
  version: "0.1.0",
  palette: {
    bg: "#0f1115",
    surface: "#161a21",
    text: "#e6e6e6",
    muted: "#8a8f98",
    dim: "#5c626d",
    border: "#2a2e37",
    accent: "#f0a35e",
    accentSoft: "#f6c79a",
    secondary: "#5fd3c4",
    success: "#6fcf97",
    warning: "#e6c07b",
    error: "#ef6b73",
  },
  wordmark: [
    "███████╗███████╗██████╗ ██████╗  ██████╗ ",
    "██╔════╝██╔════╝██╔══██╗██╔══██╗██╔═══██╗",
    "█████╗  █████╗  ██████╔╝██████╔╝██║   ██║",
    "██╔══╝  ██╔══╝  ██╔══██╗██╔══██╗██║   ██║",
    "██║     ███████╗██║  ██║██║  ██║╚██████╔╝",
    "╚═╝     ╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ",
  ],
} as const;

export const VERSION = BRAND.version;

export function releaseChannel(): string {
  return process.env.CODEAGENT_CHANNEL === "beta" ? "beta" : "stable";
}
