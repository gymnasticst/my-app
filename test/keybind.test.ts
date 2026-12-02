import assert from "node:assert/strict";
import test from "node:test";
import { KEYBIND_DEFAULTS, keybindBehavior, keybindLabel, keybindLeaderMatches, keybindMatches } from "../src/tui/keybind.js";
import { mapInputKey } from "../src/tui/input.js";

test("uses built-in defaults when no override is present", () => {
  assert.equal(keybindMatches(undefined, "command.palette.show", "p", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "command.palette.show", "p", {}), false);
});

test("matches OpenCode leader defaults for core TUI navigation", () => {
  assert.equal(keybindMatches(undefined, "session.new", "n", {}, true), true);
  assert.equal(keybindMatches(undefined, "session.list", "l", {}, true), true);
  assert.equal(keybindMatches(undefined, "model.list", "m", {}, true), true);
  assert.equal(keybindMatches(undefined, "agent.list", "a", {}, true), true);
  assert.equal(keybindMatches(undefined, "theme.switch", "t", {}, true), true);
  assert.equal(keybindMatches(undefined, "editor.open", "e", {}, true), true);
  assert.equal(keybindMatches(undefined, "session.timeline", "g", {}, true), true);
  assert.equal(keybindMatches(undefined, "session.find", "f", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "session.fork", "f", {}, true), true);
  assert.equal(keybindMatches(undefined, "session.find.next", "g", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "session.find.previous", "g", { ctrl: true, shift: true }), true);
  assert.equal(keybindMatches(undefined, "session.tab.close", "w", {}, true), true);
  assert.equal(keybindMatches(undefined, "session.tab.select.1", "1", {}, true), true);
  assert.equal(keybindMatches(undefined, "session.tab.select.1", "1", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "session.tab.select.10", "0", {}, true), true);
  assert.equal(keybindMatches(undefined, "app.exit", "q", {}, true), true);
});

test("supports comma-separated alternatives", () => {
  assert.equal(keybindMatches({ "command.palette.show": "ctrl+p,alt+k" }, "command.palette.show", "k", { alt: true }), true);
});

test("supports explicit false and none disabling", () => {
  assert.equal(keybindMatches({ "command.palette.show": false }, "command.palette.show", "p", { ctrl: true }), false);
  assert.equal(keybindMatches({ "command.palette.show": "none" }, "command.palette.show", "p", { ctrl: true }), false);
  assert.equal(keybindLabel({ "command.palette.show": false }, "command.palette.show"), "disabled");
});

test("matches named keys and modifier combinations", () => {
  assert.equal(keybindMatches({ "session.interrupt": "escape" }, "session.interrupt", "", { escape: true }), true);
  assert.equal(keybindMatches({ "agent.cycle.reverse": "shift+tab" }, "agent.cycle.reverse", "", { tab: true, shift: true }), true);
  assert.equal(keybindMatches({ "session.page.up": "pageup" }, "session.page.up", "", { pageUp: true }), true);
});

test("supports configurable leader sequences and timeout-independent matching", () => {
  assert.equal(keybindLeaderMatches(undefined, "x", { ctrl: true }), true);
  assert.equal(keybindMatches({ "session.new": "<leader>n" }, "session.new", "n", {}, true), true);
  assert.equal(keybindMatches({ "session.new": "<leader>n" }, "session.new", "n", {}, false), false);
  assert.equal(keybindMatches({ "session.new": "alt+n,<leader>n" }, "session.new", "n", { alt: true }, false), true);
  assert.equal(keybindLeaderMatches({ leader: "alt+space" }, " ", { alt: true }), true);
  assert.equal(keybindLeaderMatches({ leader: false }, "x", { ctrl: true }), false);
});


test("supports array alternatives and structured key strokes", () => {
  assert.equal(keybindMatches({ "command.palette.show": ["ctrl+p", "alt+k"] }, "command.palette.show", "k", { alt: true }), true);
  assert.equal(keybindMatches({ "command.palette.show": { name: "p", ctrl: true } }, "command.palette.show", "p", { ctrl: true }), true);
});

test("supports OpenCode binding descriptors and release filtering", () => {
  assert.equal(keybindMatches({ paste: { key: "ctrl+v", preventDefault: false } }, "paste", "v", { ctrl: true }), true);
  assert.deepEqual(
    keybindBehavior({ paste: { key: "ctrl+v", preventDefault: false } }, "paste", "v", { ctrl: true }),
    { preventDefault: false, fallthrough: false },
  );
  assert.equal(keybindMatches({ paste: { key: "ctrl+v", event: "release" } }, "paste", "v", { ctrl: true }), false);
  assert.equal(keybindMatches({ paste: { key: "ctrl+v", event: "release" } }, "paste", "v", { ctrl: true }, false, "release"), true);
  assert.equal(keybindBehavior({ paste: { key: "ctrl+v", event: "release" } }, "paste", "v", { ctrl: true }), undefined);
  assert.deepEqual(
    keybindBehavior({ paste: { key: "ctrl+v", event: "release" } }, "paste", "v", { ctrl: true }, false, "release"),
    { preventDefault: true, fallthrough: false },
  );
  assert.equal(keybindMatches({ paste: { key: "ctrl+v" } }, "paste", "v", { ctrl: true }, false, "release"), false);
  assert.equal(keybindMatches({ paste: [{ key: { name: "v", ctrl: true }, fallthrough: true }] }, "paste", "v", { ctrl: true }), true);
  assert.deepEqual(
    keybindBehavior({ paste: [{ key: { name: "v", ctrl: true }, fallthrough: true }] }, "paste", "v", { ctrl: true }),
    { preventDefault: true, fallthrough: true },
  );
});

test("formats structured bindings for the settings label", () => {
  assert.equal(keybindLabel({ paste: ["ctrl+v", { key: "shift+insert" }] }, "paste"), "ctrl+v, {\"key\":\"shift+insert\"}");
});

test("maps OpenTUI Alt, Meta, Super and navigation keys without conflating modifiers", () => {
  const meta = mapInputKey({ name: "k", ctrl: false, shift: false, meta: true, option: false });
  assert.equal(meta.alt, false);
  assert.equal(meta.meta, true);

  const alt = mapInputKey({ name: "k", ctrl: false, shift: false, meta: false, option: true });
  assert.equal(alt.alt, true);
  assert.equal(alt.meta, false);

  const superKey = mapInputKey({ name: "k", ctrl: false, shift: false, meta: false, option: false, super: true, hyper: true });
  assert.equal(superKey.super, true);
  assert.equal(superKey.hyper, true);
  assert.equal(superKey.meta, false);

  assert.equal(mapInputKey({ name: "home", ctrl: false, shift: false, meta: false, option: false }).home, true);
  assert.equal(mapInputKey({ name: "end", ctrl: false, shift: false, meta: false, option: false }).end, true);
});

test("uses neutral settings action while preserving the legacy config alias", () => {
  assert.equal(keybindMatches(undefined, "settings.open", ",", { ctrl: true }), true);
  assert.equal(keybindMatches({ "opencode.settings": "alt+comma" }, "settings.open", ",", { alt: true }), true);
  assert.equal(keybindLabel({ "opencode.settings": "alt+comma" }, "settings.open"), "alt+comma");
});


test("TUI help shortcuts match the default keybindings", () => {
  assert.equal(KEYBIND_DEFAULTS["session.new"], "ctrl+n,<leader>n");
  assert.equal(KEYBIND_DEFAULTS["session.tab.close"], "ctrl+w,<leader>w");
  assert.equal(KEYBIND_DEFAULTS["session.toggle.tool_output"], "ctrl+e");
  assert.equal(KEYBIND_DEFAULTS["session.toggle.reasoning"], "ctrl+r");
  assert.equal(KEYBIND_DEFAULTS["theme.switch"], "ctrl+t,<leader>t");

  assert.equal(keybindMatches(undefined, "session.new", "n", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "session.tab.close", "w", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "session.toggle.tool_output", "e", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "session.toggle.reasoning", "r", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "theme.switch", "t", { ctrl: true }), true);
});

test("matches OpenCode session tab cycling and reopen shortcuts", () => {
  assert.equal(KEYBIND_DEFAULTS["session.tab.next"], "ctrl+tab,alt+down");
  assert.equal(KEYBIND_DEFAULTS["session.tab.previous"], "ctrl+shift+tab,alt+up");
  assert.equal(KEYBIND_DEFAULTS["session.tab.reopen"], "ctrl+shift+t");

  assert.equal(keybindMatches(undefined, "session.tab.next", "", { ctrl: true, tab: true }), true);
  assert.equal(keybindMatches(undefined, "session.tab.next", "", { alt: true, downArrow: true }), true);
  assert.equal(keybindMatches(undefined, "session.tab.previous", "", { ctrl: true, shift: true, tab: true }), true);
  assert.equal(keybindMatches(undefined, "session.tab.previous", "", { alt: true, upArrow: true }), true);
  assert.equal(keybindMatches(undefined, "session.tab.reopen", "t", { ctrl: true, shift: true }), true);
});

test("matches OpenCode queued-prompt shortcut", () => {
  assert.equal(KEYBIND_DEFAULTS["prompt.queue"], "<leader>enter");
  assert.equal(keybindMatches(undefined, "prompt.queue", "", { return: true }, true), true);
  assert.equal(keybindMatches(undefined, "prompt.queue", "", { ctrl: true, return: true }), false);
});

test("provides direct provider, model and agent chooser shortcuts", () => {
  assert.equal(KEYBIND_DEFAULTS["provider.list"], "ctrl+shift+p");
  assert.equal(KEYBIND_DEFAULTS["model.list"], "ctrl+k,<leader>m");
  assert.equal(KEYBIND_DEFAULTS["agent.list"], "ctrl+g,<leader>a");
  assert.equal(keybindMatches(undefined, "provider.list", "p", { ctrl: true, shift: true }), true);
  assert.equal(keybindMatches(undefined, "model.list", "k", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "agent.list", "g", { ctrl: true }), true);
});

test("matches prompt history shortcuts", () => {
  assert.equal(keybindMatches(undefined, "prompt.history.previous", "", { alt: true, upArrow: true }), true);
  assert.equal(keybindMatches(undefined, "prompt.history.next", "", { alt: true, downArrow: true }), true);
});


test("matches OpenCode shell mode toggle", () => {
  assert.equal(KEYBIND_DEFAULTS["prompt.shell.toggle"], "!");
  assert.equal(keybindMatches(undefined, "prompt.shell.toggle", "!", {}), true);
});
