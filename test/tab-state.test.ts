import assert from "node:assert/strict";
import test from "node:test";
import {
  CLOSED_TAB_LIMIT,
  cycleTabIndex,
  recordClosedTab,
  reopenLastClosedTab,
  type TabState,
} from "../src/tui/tab-state.js";

test("tab cycling wraps in both directions and ignores a single tab", () => {
  assert.equal(cycleTabIndex(0, 0, 1), undefined);
  assert.equal(cycleTabIndex(1, 0, -1), undefined);
  assert.equal(cycleTabIndex(3, 0, -1), 2);
  assert.equal(cycleTabIndex(3, 2, 1), 0);
  assert.equal(cycleTabIndex(3, 1, 1), 2);
});

test("closed tabs are stored with their original positions and bounded history", () => {
  let stack: ReturnType<typeof recordClosedTab> = [];
  for (let index = 0; index < CLOSED_TAB_LIMIT + 3; index++) {
    stack = recordClosedTab(stack, { title: `tab-${index}` }, index);
  }
  assert.equal(stack.length, CLOSED_TAB_LIMIT);
  assert.equal(stack[0]?.tab.title, "tab-3");
  assert.equal(stack.at(-1)?.index, CLOSED_TAB_LIMIT + 2);
});

test("reopen restores the most recently closed tab at its original position", () => {
  const open: TabState[] = [{ title: "first" }, { title: "third" }];
  const stack = recordClosedTab([], { sessionId: "ses_2", title: "second" }, 1);
  const result = reopenLastClosedTab(stack, open);
  assert.ok(result);
  assert.deepEqual(result.tabs.map((tab) => tab.title), ["first", "second", "third"]);
  assert.equal(result.activeIndex, 1);
  assert.equal(result.stack.length, 0);
});

test("reopen skips deleted sessions and tabs that are already open", () => {
  const stack = [
    { tab: { sessionId: "ses_deleted", title: "deleted" }, index: 0 },
    { tab: { sessionId: "ses_open", title: "duplicate" }, index: 0 },
    { tab: { sessionId: "ses_valid", title: "valid" }, index: 0 },
  ];
  const result = reopenLastClosedTab(
    stack,
    [{ sessionId: "ses_open", title: "already open" }],
    (tab) => tab.sessionId !== "ses_deleted",
  );
  assert.ok(result);
  assert.equal(result.tab.sessionId, "ses_valid");
  assert.deepEqual(result.stack, [
    { tab: { sessionId: "ses_deleted", title: "deleted" }, index: 0 },
    { tab: { sessionId: "ses_open", title: "duplicate" }, index: 0 },
  ]);
});

test("reopen returns undefined when there is no restorable closed tab", () => {
  assert.equal(reopenLastClosedTab([], [{ title: "open" }]), undefined);
});
