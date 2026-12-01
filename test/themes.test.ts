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
