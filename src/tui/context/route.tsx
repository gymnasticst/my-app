/** @jsxImportSource @opentui/react */
import React, { createContext, useContext, useMemo, useState, useSyncExternalStore } from "react";
import { createRouteStore, type Route, type RouteStore } from "../controllers/route-store.js";

type RouteContextValue = {
  data: Route;
  navigate: (route: Route) => void;
};

const RouteContext = createContext<RouteContextValue | undefined>(undefined);

/** React adapter over framework-neutral routing; Solid can consume the same store. */
export function RouteProvider(props: { initialRoute?: Route; children: React.ReactNode }) {
  const [store] = useState<RouteStore>(() => createRouteStore(props.initialRoute));
  const data = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const value = useMemo(() => ({ data, navigate: store.navigate }), [data, store]);
  return <RouteContext.Provider value={value}>{props.children}</RouteContext.Provider>;
}

export function useRoute(): RouteContextValue {
  const value = useContext(RouteContext);
  if (!value) throw new Error("useRoute must be used inside RouteProvider");
  return value;
}
