/** @jsxImportSource @opentui/react */
import React, { createContext, useContext, useMemo, useState } from "react";

export type HomeRoute = { type: "home" };
export type SessionRoute = { type: "session"; sessionId: string };
export type Route = HomeRoute | SessionRoute;

type RouteContextValue = {
  data: Route;
  navigate: (route: Route) => void;
};

const RouteContext = createContext<RouteContextValue | undefined>(undefined);

/** Application-level route state, separate from session/backend state. */
export function RouteProvider(props: { initialRoute?: Route; children: React.ReactNode }) {
  const [data, setData] = useState<Route>(props.initialRoute ?? { type: "home" });
  const value = useMemo(() => ({ data, navigate: setData }), [data]);
  return <RouteContext.Provider value={value}>{props.children}</RouteContext.Provider>;
}

export function useRoute(): RouteContextValue {
  const value = useContext(RouteContext);
  if (!value) throw new Error("useRoute must be used inside RouteProvider");
  return value;
}
