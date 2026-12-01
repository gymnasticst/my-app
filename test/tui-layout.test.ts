import assert from "node:assert/strict";
import test from "node:test";
import {
  SESSION_CONTENT_MIN_WIDTH,
  SESSION_CONTENT_PREFERRED_WIDTH,
  SESSION_SIDEBAR_WIDTH,
  clampSessionPaneWidth,
  clampSessionTabsWidth,
  sessionFrameLayout,
  sessionSidebarFits,
} from "../src/tui/layout.js";

test("uses the OpenCode session-pane breakpoint", () => {
  assert.equal(sessionSidebarFits(SESSION_SIDEBAR_WIDTH + SESSION_CONTENT_PREFERRED_WIDTH - 1), false);
  assert.equal(sessionSidebarFits(SESSION_SIDEBAR_WIDTH + SESSION_CONTENT_PREFERRED_WIDTH), true);
});

test("keeps the session content above its minimum width", () => {
  const layout = sessionFrameLayout(120, true, false);
  assert.equal(layout.sidebarWidth, SESSION_SIDEBAR_WIDTH);
  assert.ok(layout.contentWidth >= SESSION_CONTENT_MIN_WIDTH);
  assert.equal(sessionFrameLayout(80, false, true).sidebarWidth, 0);
});

test("reserves scrollbar width without collapsing the transcript", () => {
  const withoutScrollbar = sessionFrameLayout(132, true, false);
  const withScrollbar = sessionFrameLayout(132, true, true);
  assert.equal(withoutScrollbar.sidebarWidth, withScrollbar.sidebarWidth);
  assert.equal(withoutScrollbar.contentWidth - withScrollbar.contentWidth, 3);
  assert.ok(withScrollbar.contentWidth >= SESSION_CONTENT_MIN_WIDTH);
});

test("clamps side panes to available terminal width", () => {
  assert.ok(clampSessionTabsWidth(SESSION_SIDEBAR_WIDTH, 90) <= 90 - SESSION_CONTENT_MIN_WIDTH);
  assert.ok(clampSessionPaneWidth(1000, 120) <= 120 - SESSION_CONTENT_MIN_WIDTH);
  assert.ok(clampSessionPaneWidth(1, 120) >= 24);
});
