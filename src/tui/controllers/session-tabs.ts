export interface SessionTabsWindow {
  start: number;
  end: number;
  before: number;
  after: number;
}

/** Selects a window of tabs while reserving slots for overflow indicators. */
export function sessionTabsWindow(total: number, selected: number, slots: number): SessionTabsWindow {
  if (total <= 0 || slots <= 0) return { start: 0, end: 0, before: 0, after: 0 };

  const index = Math.max(0, Math.min(total - 1, selected));
  if (total <= slots) return { start: 0, end: total, before: 0, after: 0 };
  if (slots === 1) return { start: index, end: index + 1, before: 0, after: 0 };

  let visible = Math.min(total, slots);
  let start = Math.max(0, Math.min(index - Math.floor(visible / 2), total - visible));
  let end = start + visible;
  const indicators = (start > 0 ? 1 : 0) + (end < total ? 1 : 0);

  visible = Math.max(1, slots - indicators);
  start = Math.max(0, Math.min(index - Math.floor(visible / 2), total - visible));
  end = start + visible;

  return {
    start,
    end,
    before: start,
    after: total - end,
  };
}
