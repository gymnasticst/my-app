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

test("all native themes keep dim text readable", () => {
  for (const name of ["codeagent", "ocean", "amber", "paper", "mono"]) {
    const { bg, dim } = getTheme(name).colors;
    const values = [luminance(bg), luminance(dim)].sort((a, b) => b - a);
    const contrast = (values[0]! + 0.05) / (values[1]! + 0.05);
    assert.ok(contrast >= 4.5, `${name}.dim contrast is ${contrast.toFixed(2)}:1`);
  }
});


test("OpenCode-derived themes meet text and component-boundary contrast", () => {
  const native = new Set(["codeagent", "ocean", "amber", "paper", "mono"]);
  for (const theme of THEMES.filter((entry) => !native.has(entry.name))) {
    const background = luminance(theme.colors.bg);
    const dim = luminance(theme.colors.dim);
    const border = luminance(theme.colors.border);
    const textContrast = (Math.max(background, dim) + 0.05) / (Math.min(background, dim) + 0.05);
    const borderContrast = (Math.max(background, border) + 0.05) / (Math.min(background, border) + 0.05);
    assert.ok(textContrast >= 4.5, `${theme.name}.dim contrast is ${textContrast.toFixed(2)}:1`);
    assert.ok(borderContrast >= 3, `${theme.name}.border contrast is ${borderContrast.toFixed(2)}:1`);
  }
});
