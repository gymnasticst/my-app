import { useRef, useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { TabState, ClosedTab } from "../tab-state.js";

export interface SessionTabsController {
  tabs: TabState[];
  setTabs: Dispatch<SetStateAction<TabState[]>>;
  activeIndex: number;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
  tabsRef: MutableRefObject<TabState[]>;
  activeRef: MutableRefObject<number>;
  closedTabsRef: MutableRefObject<ClosedTab[]>;
}

/**
 * Owns the mutable tab selection model shared by keyboard actions and async
 * agent callbacks. The refs are refreshed during render so callbacks always
 * observe the latest committed tab state without duplicating synchronization
 * throughout AppContent.
 */
export function useSessionTabs(initialTab: TabState): SessionTabsController {
  const [tabs, setTabs] = useState<TabState[]>([initialTab]);
  const [activeIndex, setActiveIndex] = useState(0);
  const tabsRef = useRef(tabs);
  const activeRef = useRef(activeIndex);
  const closedTabsRef = useRef<ClosedTab[]>([]);

  tabsRef.current = tabs;
  activeRef.current = activeIndex;

  return {
    tabs,
    setTabs,
    activeIndex,
    setActiveIndex,
    tabsRef,
    activeRef,
    closedTabsRef,
  };
}
