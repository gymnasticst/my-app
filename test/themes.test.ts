import assert from "node:assert/strict";
import test from "node:test";
import { getTheme, nextTheme, THEMES } from "../src/tui/themes.js";

test("ships the CodeAgent theme and the full OpenCode built-in palette set", () => {
  assert.ok(THEMES.some((theme) => theme.name === "codeagent"));
  assert.equal(THEMES.length, 95);
  assert.equal(new Set(THEMES.map((theme) => theme.name)).size, THEMES.length);
});

test("every theme exposes a complete valid terminal palette", () => {
  const keys = [
    "bg", "surface", "border", "text", "muted", "dim", "accent", "secondary",
    "success", "warning", "error", "selectionText", "user", "assistant", "code",
  ] as const;
  for (const theme of THEMES) {
    for (const key of keys) {
      assert.match(theme.colors[key], /^#[0-9a-f]{6}$/i, `${theme.name}.${key}`);
    }
  }
});

test("theme lookup and cycling are stable for OpenCode theme names", () => {
  assert.equal(getTheme("catppuccin").name, "catppuccin");
  assert.equal(getTheme("nord").name, "nord");
  assert.equal(getTheme("catppuccin-light").name, "catppuccin-light");
  assert.equal(getTheme("unknown-theme").name, "codeagent");
  assert.equal(nextTheme("catppuccin").name, "catppuccin-light");
});

function luminance(hex: string): number {
  const channels = hex.slice(1).match(/../g)!.map((part) => Number.parseInt(part, 16) / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function contrast(first: string, second: string): number {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}

test("all themes use balanced readable text, accents and subtle borders", () => {
  for (const theme of THEMES) {
    const { bg, text, muted, dim, border } = theme.colors;
    const assertRange = (name: string, value: number, min: number, max: number) => {
      assert.ok(
        value >= min && value <= max,
        `${theme.name}.${name} contrast is ${value.toFixed(2)}:1 (expected ${min}–${max}:1)`,
      );
    };

    assertRange("text", contrast(text, bg), 7, 8.6);
    assertRange("muted", contrast(muted, bg), 5, 6.1);
    assertRange("dim", contrast(dim, bg), 4.5, 5.1);
    assertRange("border", contrast(border, bg), 1.7, 2.6);

    for (const key of ["accent", "secondary", "success", "warning", "error", "user", "assistant", "code"] as const) {
      assertRange(key, contrast(theme.colors[key], bg), 4.5, 6.1);
    }
  }
});

test("light OpenCode themes keep both foreground text and accents readable", () => {
  const lightThemes = THEMES.filter((theme) => theme.name.endsWith("-light"));
  assert.ok(lightThemes.length > 0);
  for (const theme of lightThemes) {
    assert.ok(contrast(theme.colors.text, theme.colors.bg) >= 7, `${theme.name} body text`);
    assert.ok(contrast(theme.colors.accent, theme.colors.bg) >= 4.5, `${theme.name} accent`);
    assert.ok(contrast(theme.colors.secondary, theme.colors.bg) >= 4.5, `${theme.name} secondary`);
  }
});
