import assert from "node:assert/strict";
import test from "node:test";
import {
  adaptiveSessionTabLayout,
  closeSessionTab,
  cycleSessionTab,
  moveSessionTab,
  moveSessionTabHistory,
  openSessionTab,
  recordClosedSessionTab,
  recordSessionTabHistory,
  reopenSessionTab,
} from "../src/tui/controllers/session-tabs-model.js";

const tab = (sessionID: string, title = sessionID) => ({ sessionID, title });

test("opening an existing tab updates its title without changing its position", () => {
  const tabs = [tab("a", "old"), tab("b")];
  const next = openSessionTab(tabs, tab("a", "renamed"));
  assert.deepEqual(next, [tab("a", "renamed"), tab("b")]);
  assert.notEqual(next, tabs);
  assert.equal(openSessionTab(next, tab("a", "renamed")), next);
});

test("closing a tab chooses the next neighbour, then the previous one", () => {
  const tabs = [tab("a"), tab("b"), tab("c")];
  assert.deepEqual(closeSessionTab(tabs, "b"), { tabs: [tab("a"), tab("c")], next: "c" });
  assert.deepEqual(closeSessionTab(tabs, "c"), { tabs: [tab("a"), tab("b")], next: "b" });
});

test("reopening restores the closed tab at its original index", () => {
  const original = [tab("a"), tab("b"), tab("c")];
  const closed = recordClosedSessionTab([], original[1]!, 1);
  const remaining = [original[0]!, original[2]!];
  assert.deepEqual(reopenSessionTab(closed, remaining), {
    stack: [],
    tabs: original,
    sessionID: "b",
  });
});

test("moving tabs preserves identity and clamps the destination", () => {
  const tabs = [tab("a"), tab("b"), tab("c")];
  assert.deepEqual(moveSessionTab(tabs, "c", 0), [tab("c"), tab("a"), tab("b")]);
  assert.deepEqual(moveSessionTab(tabs, "a", 99), [tab("b"), tab("c"), tab("a")]);
  assert.equal(moveSessionTab(tabs, "missing", 0), tabs);
});

test("cycling skips non-matching tabs and wraps in either direction", () => {
  const tabs = [tab("a"), tab("b"), tab("c")];
  assert.equal(cycleSessionTab(tabs, "a", 1, (item) => item.sessionID !== "b")?.sessionID, "c");
  assert.equal(cycleSessionTab(tabs, "a", -1)?.sessionID, "c");
});

test("tab history truncates forward entries and moves only to open sessions", () => {
  let history = { entries: [] as string[], index: -1 };
  history = recordSessionTabHistory(history, "a");
  history = recordSessionTabHistory(history, "b");
  history = recordSessionTabHistory(history, "c");
  const back = moveSessionTabHistory(history, [tab("a"), tab("b"), tab("c")], "c", -1);
  assert.equal(back.sessionID, "b");
  const forward = moveSessionTabHistory(back.history, [tab("a"), tab("b"), tab("c")], "b", 1);
  assert.equal(forward.sessionID, "c");
  assert.deepEqual(recordSessionTabHistory(back.history, "d"), {
    entries: ["a", "b", "d"],
    index: 2,
  });
});

test("adaptive tab layout always keeps a valid visible range and the active tab", () => {
  const tabs = Array.from({ length: 12 }, (_, index) => tab(String(index)));
  const layout = adaptiveSessionTabLayout(tabs, "9", 72, 0);
  assert.ok(layout.tabs.some((item) => item.sessionID === "9"));
  assert.equal(layout.before + layout.tabs.length + layout.after, tabs.length);
  assert.equal(layout.widths.length, layout.tabs.length);
  assert.ok(layout.widths.every((width) => width >= 0));
});

test("adaptive layout keeps the active tab visible across narrow and wide terminals", () => {
  const tabs = Array.from({ length: 30 }, (_, index) => tab(String(index)));
  for (const width of [1, 2, 8, 16, 24, 40, 72, 120, 240]) {
    for (const active of ["0", "14", "29"]) {
      const layout = adaptiveSessionTabLayout(tabs, active, width);
      assert.ok(layout.tabs.some((item) => item.sessionID === active), `active ${active} missing at width ${width}`);
      assert.equal(layout.before + layout.tabs.length + layout.after, tabs.length);
      assert.equal(layout.widths.length, layout.tabs.length);
      assert.ok(layout.widths.every((value) => Number.isInteger(value) && value >= 0));
    }
  }
});
