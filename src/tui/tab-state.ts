export interface TabState {
  sessionId?: string;
  title: string;
}

export interface ClosedTab {
  tab: TabState;
  index: number;
}

export const CLOSED_TAB_LIMIT = 25;

export function cycleTabIndex(length: number, activeIndex: number, direction: 1 | -1): number | undefined {
  if (length <= 1) return undefined;
  const current = Math.max(0, Math.min(activeIndex, length - 1));
  return (current + direction + length) % length;
}

export function recordClosedTab(
  stack: readonly ClosedTab[],
  tab: TabState,
  index: number,
): ClosedTab[] {
  return [...stack, { tab: { ...tab }, index: Math.max(0, index) }].slice(-CLOSED_TAB_LIMIT);
}

export function reopenLastClosedTab(
  stack: readonly ClosedTab[],
  openTabs: readonly TabState[],
  canRestore: (tab: TabState) => boolean = () => true,
): { stack: ClosedTab[]; tabs: TabState[]; activeIndex: number; tab: TabState } | undefined {
  const remaining = [...stack];
  while (remaining.length > 0) {
    const closed = remaining.pop()!;
    if (!canRestore(closed.tab)) continue;
    if (
      closed.tab.sessionId &&
      openTabs.some((tab) => tab.sessionId === closed.tab.sessionId)
    ) {
      continue;
    }

    const activeIndex = Math.min(closed.index, openTabs.length);
    const tabs = openTabs.map((tab) => ({ ...tab }));
    const tab = { ...closed.tab };
    tabs.splice(activeIndex, 0, tab);
    return { stack: remaining, tabs, activeIndex, tab };
  }
  return undefined;
}
