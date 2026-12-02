/**
 * Responsive terminal geometry aligned with OpenCode's layout.
 * Kept framework-neutral so sizing behavior can be unit tested.
 */
export const SESSION_SIDEBAR_WIDTH = 42;
export const SESSION_TABS_COMPACT_WIDTH = 5;
export const SESSION_TABS_COMPACT_BREAKPOINT = 12;
export const SESSION_SIDEBAR_MAX_WIDTH = 72;
export const SESSION_CONTENT_MIN_WIDTH = 44;
export const SESSION_CONTENT_PREFERRED_WIDTH = 64;
const SESSION_FRAME_GUTTER = 5;

export function sessionSidebarFits(total: number, width = SESSION_SIDEBAR_WIDTH): boolean {
  return total >= width + SESSION_CONTENT_PREFERRED_WIDTH + SESSION_FRAME_GUTTER;
}

export function clampSessionTabsWidth(width: number, total: number): number {
  return Math.max(
    SESSION_TABS_COMPACT_WIDTH,
    Math.min(width, SESSION_SIDEBAR_MAX_WIDTH, total - SESSION_CONTENT_MIN_WIDTH - SESSION_FRAME_GUTTER),
  );
}

export function clampSessionPaneWidth(width: number, total: number): number {
  const half = Math.max(1, Math.floor(total / 2));
  return Math.max(
    Math.min(24, half),
    Math.min(width, Math.max(half, total - SESSION_CONTENT_MIN_WIDTH)),
  );
}

export interface SessionFrameLayout {
  sidebarWidth: number;
  contentWidth: number;
}

export function sessionFrameLayout(
  totalWidth: number,
  showSidebar: boolean,
  showScrollbar: boolean,
  preferredSidebarWidth = SESSION_SIDEBAR_WIDTH,
): SessionFrameLayout {
  const safeWidth = Math.max(1, Math.floor(totalWidth));
  const sidebarWidth = showSidebar && safeWidth >= SESSION_CONTENT_MIN_WIDTH + SESSION_TABS_COMPACT_WIDTH + SESSION_FRAME_GUTTER
    ? clampSessionTabsWidth(preferredSidebarWidth, safeWidth)
    : 0;
  const contentWidth = Math.max(
    1,
    safeWidth - sidebarWidth - (sidebarWidth ? 3 : 0) - (showScrollbar ? 3 : 0) - 2,
  );
  return { sidebarWidth, contentWidth };
}

export function routeContentHeight(
  totalHeight: number,
  _route: "home" | "session",
  permissionPending = false,
): number {
  // The shared shell owns only its header, tabs and status row. Route-specific
  // composers are rendered by their route and therefore are not reserved here.
  const fixedHeight = 3;
  return Math.max(
    3,
    Math.floor(totalHeight) - fixedHeight -
      (permissionPending ? 4 : 0),
  );
}
