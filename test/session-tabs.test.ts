import assert from "node:assert/strict";
import test from "node:test";
import { sessionTabsWindow } from "../src/tui/controllers/session-tabs.js";

test("session tab rail shows every tab when the list fits", () => {
  assert.deepEqual(sessionTabsWindow(4, 2, 6), { start: 0, end: 4, before: 0, after: 0 });
});

test("session tab rail keeps the first selected tab visible and signals trailing overflow", () => {
  assert.deepEqual(sessionTabsWindow(12, 0, 5), { start: 0, end: 4, before: 0, after: 8 });
});

test("session tab rail keeps a middle selection visible with overflow on both sides", () => {
  const result = sessionTabsWindow(12, 6, 5);
  assert.ok(result.start <= 6 && result.end > 6);
  assert.equal(result.end - result.start, 3);
  assert.ok(result.before > 0);
  assert.ok(result.after > 0);
});

test("session tab rail keeps the final selected tab visible", () => {
  assert.deepEqual(sessionTabsWindow(12, 11, 5), { start: 8, end: 12, before: 8, after: 0 });
});

test("session tab rail handles a one-slot terminal", () => {
  assert.deepEqual(sessionTabsWindow(12, 9, 1), { start: 9, end: 10, before: 0, after: 0 });
});

test("session tab rail keeps the selected tab visible with two slots", () => {
  assert.deepEqual(sessionTabsWindow(12, 11, 2), { start: 11, end: 12, before: 11, after: 0 });
});
