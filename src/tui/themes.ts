import { OPENCODE_THEME_PALETTES } from "./opencode-themes.js";

export interface ThemeColors {
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  dim: string;
  accent: string;
  secondary: string;
  success: string;
  warning: string;
  error: string;
  selectionText: string;
  user: string;
  assistant: string;
  code: string;
}

export interface Theme {
  name: string;
  label: string;
  colors: ThemeColors;
}

type OpenCodePalette = {
  neutral: string;
  ink: string;
  primary: string;
  success: string;
  warning: string;
  error: string;
  info: string;
};


function mixHex(foreground: string, background: string, amount: number): string {
  const parse = (value: string) => Number.parseInt(value.slice(1), 16);
  const a = parse(foreground);
  const b = parse(background);
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - amount) + ((b >> shift) & 255) * amount);
  return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(hex: string): number {
  const channels = hex.slice(1).match(/../g)!.map((part) => Number.parseInt(part, 16) / 255);
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
}

function contrastRatio(first: string, second: string): number {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}

function ensureContrast(foreground: string, background: string, minimum: number): string {
  if (contrastRatio(foreground, background) >= minimum) return foreground;
  const target = contrastRatio("#000000", background) >= contrastRatio("#ffffff", background) ? "#000000" : "#ffffff";
  for (let step = 1; step <= 100; step++) {
    const candidate = mixHex(foreground, target, step / 100);
    if (contrastRatio(candidate, background) >= minimum) return candidate;
  }
  return target;
}

export const THEMES: Theme[] = [
  {
    name: "codeagent",
    label: "CodeAgent (graphite + amber)",
    colors: {
      bg: "#0f1115",
      surface: "#1a1f27",
      border: "#2f3540",
      text: "#e6e6e6",
      muted: "#8a8f98",
      dim: "#858b96",
      accent: "#f0a35e",
      secondary: "#5fd3c4",
      success: "#6fcf97",
      warning: "#e6c07b",
      error: "#ef6b73",
      selectionText: "#0f1115",
      user: "#f0a35e",
      assistant: "#5fd3c4",
      code: "#b8c0cc",
    },
  },
  {
    name: "ocean",
    label: "Ocean (deep blue + mint)",
    colors: {
      bg: "#0b1220",
      surface: "#132033",
      border: "#26374f",
      text: "#dbe7f3",
      muted: "#7f93a8",
      dim: "#7f93a8",
      accent: "#62b6ff",
      secondary: "#64e2c4",
      success: "#7ee2a8",
      warning: "#f2c66d",
      error: "#ff7a85",
      selectionText: "#0b1220",
      user: "#62b6ff",
      assistant: "#64e2c4",
      code: "#a9bdd2",
    },
  },
  {
    name: "amber",
    label: "Amber (warm terminal)",
    colors: {
      bg: "#14100a",
      surface: "#211a11",
      border: "#3d3020",
      text: "#f0e6d2",
      muted: "#a3957d",
      dim: "#a3957d",
      accent: "#ffb454",
      secondary: "#e8d284",
      success: "#a8d08d",
      warning: "#ffd479",
      error: "#ff8a7a",
      selectionText: "#14100a",
      user: "#ffb454",
      assistant: "#e8d284",
      code: "#d9cdb8",
    },
  },
  {
    name: "mono",
    label: "Mono (high contrast)",
    colors: {
      bg: "#000000",
      surface: "#151515",
      border: "#3a3a3a",
      text: "#f2f2f2",
      muted: "#9a9a9a",
      dim: "#9a9a9a",
      accent: "#ffffff",
      secondary: "#c9c9c9",
      success: "#a8e6a3",
      warning: "#e6d7a3",
      error: "#ff9b9b",
      selectionText: "#000000",
      user: "#ffffff",
      assistant: "#c9c9c9",
      code: "#dddddd",
    },
  },
  {
    name: "paper",
    label: "Paper (light terminal)",
    colors: {
      bg: "#f7f5f0",
      surface: "#ece8df",
      border: "#c9c2b4",
      text: "#23211d",
      muted: "#6b655b",
      dim: "#6b655b",
      accent: "#a3560f",
      secondary: "#0e6f63",
      success: "#2f7d3a",
      warning: "#8a6100",
      error: "#b3261e",
      selectionText: "#f7f5f0",
      user: "#a3560f",
      assistant: "#0e6f63",
      code: "#3b3832",
    },
  },
];

const openCodeThemes: Theme[] = OPENCODE_THEME_PALETTES.flatMap(
  ({ id, name, palette, lightPalette }) => {
    const makeTheme = (
      themeName: string,
      label: string,
      colors: OpenCodePalette,
    ): Theme => ({
      name: themeName,
      label,
      colors: {
        bg: colors.neutral,
        surface: colors.neutral,
        border: mixHex(colors.neutral, colors.ink, 0.75),
        text: colors.ink,
        muted: colors.ink,
        dim: colors.ink,
        accent: colors.primary,
        secondary: colors.info,
        success: colors.success,
        warning: colors.warning,
        error: colors.error,
        selectionText: colors.neutral,
        user: colors.primary,
        assistant: colors.info,
        code: colors.info,
      },
    });
    return [
      makeTheme(id, name, palette),
      makeTheme(`${id}-light`, `${name} Light`, lightPalette),
    ];
  },
);

THEMES.push(...openCodeThemes);

// Preserve each palette hue while ensuring essential terminal boundaries and dim text
// remain legible against the theme background.
for (const theme of THEMES) {
  theme.colors.dim = ensureContrast(theme.colors.dim, theme.colors.bg, 4.5);
  theme.colors.border = ensureContrast(theme.colors.border, theme.colors.bg, 3);
}

export function getTheme(name: string | undefined): Theme {
  return THEMES.find((theme) => theme.name === name) ?? THEMES[0]!;
}

export function nextTheme(name: string): Theme {
  const index = THEMES.findIndex((theme) => theme.name === name);
  return THEMES[(index + 1 + THEMES.length) % THEMES.length]!;
}
