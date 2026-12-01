import assert from "node:assert/strict";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { cycleSetting, settingCategory, settingLabel, settingValue, uiSettings, updateSetting } from "../src/tui/settings.js";

test("every TUI setting has a unique id and category", () => {
  const settings = uiSettings();
  const ids = settings.map((setting) => setting.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const setting of settings) {
    assert.ok(setting.category.length > 0, setting.id);
    assert.ok(setting.title.length > 0, setting.id);
    assert.ok(setting.description.length > 0, setting.id);
    assert.ok(setting.values.length >= 2, setting.id);
    assert.ok(setting.values.includes(setting.defaultValue), setting.id);
  }
});

test("every setting default maps to a valid typed CodeAgent config", () => {
  for (const setting of uiSettings()) {
    const next = updateSetting({}, setting, setting.defaultValue);
    const parsed = ConfigSchema.safeParse(next);
    assert.equal(parsed.success, true, setting.id + ": " + (parsed.success ? "" : parsed.error.message));
  }
});

test("toggle settings convert on/off strings into boolean config values", () => {
  const setting = uiSettings().find((entry) => entry.id === "sandbox.enabled");
  assert.ok(setting);
  const enabled = updateSetting({}, setting, "on");
  const disabled = updateSetting(enabled, setting, "off");
  assert.equal(enabled.sandbox && (enabled.sandbox as Record<string, unknown>).enabled, true);
  assert.equal(disabled.sandbox && (disabled.sandbox as Record<string, unknown>).enabled, false);
  assert.equal(ConfigSchema.parse(enabled).sandbox?.enabled, true);
  assert.equal(ConfigSchema.parse(disabled).sandbox?.enabled, false);
});

test("numeric settings are stored as numbers, not strings", () => {
  for (const [id, value] of [["tui.scrollStep", "24"], ["attention.volume", "0.75"]] as const) {
    const setting = uiSettings().find((entry) => entry.id === id);
    assert.ok(setting);
    const config = updateSetting({}, setting, value);
    assert.equal(typeof (id === "tui.scrollStep"
      ? (config.tui as Record<string, unknown>).scrollStep
      : (config.attention as Record<string, unknown>).volume), "number");
    assert.doesNotThrow(() => ConfigSchema.parse(config));
  }
});

test("setting values read nested booleans and numbers without losing type", () => {
  const sandbox = uiSettings().find((entry) => entry.id === "sandbox.enabled");
  const volume = uiSettings().find((entry) => entry.id === "attention.volume");
  assert.ok(sandbox);
  assert.ok(volume);
  assert.equal(settingValue({ sandbox: { enabled: true } }, sandbox), "on");
  assert.equal(settingValue({ attention: { volume: 0.75 } }, volume), "0.75");
  assert.equal(settingLabel(sandbox, "off"), "off");
});

test("settings cycle in both directions and wrap at the ends", () => {
  const setting = uiSettings().find((entry) => entry.id === "session.verbosity");
  assert.ok(setting);
  assert.equal(cycleSetting(setting, "low", 1), "medium");
  assert.equal(cycleSetting(setting, "low", -1), "high");
  assert.equal(cycleSetting(setting, "high", 1), "low");
});


test("leader timeout is configurable and persisted as a number", () => {
  const setting = uiSettings().find((entry) => entry.id === "leader.timeout");
  assert.ok(setting);
  const config = updateSetting({}, setting, "2000");
  assert.equal((config.leader as Record<string, unknown>).timeout, 2000);
  assert.equal(settingValue(config, setting), "2000");
  assert.doesNotThrow(() => ConfigSchema.parse(config));
});

test("settings are grouped into OpenCode-style categories", () => {
  assert.equal(settingCategory("theme"), "Appearance");
  assert.equal(settingCategory("session.thinking"), "Session");
  assert.equal(settingCategory("tabs.mode"), "Tabs");
  assert.equal(settingCategory("permission.bash"), "Permissions");
  assert.equal(settingCategory("keybind:session.new"), "Keybinds");
  assert.equal(settingCategory("unknown.setting"), "Other");
});
