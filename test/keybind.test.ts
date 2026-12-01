import assert from "node:assert/strict";
import test from "node:test";
import { keybindLabel, keybindLeaderMatches, keybindMatches } from "../src/tui/keybind.js";

test("uses built-in defaults when no override is present", () => {
  assert.equal(keybindMatches(undefined, "command.palette.show", "p", { ctrl: true }), true);
  assert.equal(keybindMatches(undefined, "command.palette.show", "p", {}), false);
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
