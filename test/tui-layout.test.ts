import assert from "node:assert/strict";
import test from "node:test";
import {
  SESSION_CONTENT_MIN_WIDTH,
  SESSION_CONTENT_PREFERRED_WIDTH,
  SESSION_SIDEBAR_WIDTH,
  SESSION_TABS_COMPACT_WIDTH,
  clampSessionPaneWidth,
  clampSessionTabsWidth,
  sessionFrameLayout,
  sessionSidebarFits,
  routeContentHeight,
} from "../src/tui/layout.js";

test("uses the OpenCode session-pane breakpoint including frame gutters", () => {
  const breakpoint = SESSION_SIDEBAR_WIDTH + SESSION_CONTENT_PREFERRED_WIDTH + 5;
  assert.equal(sessionSidebarFits(breakpoint - 1), false);
  assert.equal(sessionSidebarFits(breakpoint), true);
});

test("keeps the session content above its minimum width", () => {
  const layout = sessionFrameLayout(120, true, false);
  assert.equal(layout.sidebarWidth, SESSION_SIDEBAR_WIDTH);
  assert.ok(layout.contentWidth >= SESSION_CONTENT_MIN_WIDTH);
  assert.equal(sessionFrameLayout(80, false, true).sidebarWidth, 0);
});

test("hides the sidebar when the terminal cannot preserve minimum content width", () => {
  assert.deepEqual(sessionFrameLayout(53, true, false), { sidebarWidth: 0, contentWidth: 51 });
  const layout = sessionFrameLayout(54, true, false);
  assert.equal(layout.sidebarWidth, SESSION_TABS_COMPACT_WIDTH);
  assert.equal(layout.contentWidth, SESSION_CONTENT_MIN_WIDTH);
});

test("reserves scrollbar width without collapsing the transcript", () => {
  const withoutScrollbar = sessionFrameLayout(132, true, false);
  const withScrollbar = sessionFrameLayout(132, true, true);
  assert.equal(withoutScrollbar.sidebarWidth, withScrollbar.sidebarWidth);
  assert.equal(withoutScrollbar.contentWidth - withScrollbar.contentWidth, 3);
  assert.ok(withScrollbar.contentWidth >= SESSION_CONTENT_MIN_WIDTH);
});

test("clamps side panes to available terminal width including separators and padding", () => {
  assert.ok(clampSessionTabsWidth(SESSION_SIDEBAR_WIDTH, 90) <= 90 - SESSION_CONTENT_MIN_WIDTH - 5);
  assert.ok(clampSessionPaneWidth(1000, 120) <= 120 - SESSION_CONTENT_MIN_WIDTH);
  assert.ok(clampSessionPaneWidth(1, 120) >= 24);
});

test("reserves the Home composer in the centered route and the Session composer in the footer", () => {
  assert.equal(routeContentHeight(40, "home"), 37);
  assert.equal(routeContentHeight(40, "session"), 37);
});

test("route height reserves permission and todo panels while dialogs remain overlays", () => {
  assert.equal(routeContentHeight(40, "session", true), 33);
  assert.equal(routeContentHeight(12, "session", true), 5);
});

test("uses and clamps a preferred session sidebar width", () => {
  const layout = sessionFrameLayout(140, true, false, 56);
  assert.equal(layout.sidebarWidth, 56);
  assert.ok(layout.contentWidth >= SESSION_CONTENT_MIN_WIDTH);
});
