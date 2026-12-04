/** @jsxImportSource @opentui/solid */
import { createContext, useContext, type ParentProps } from "solid-js";
import { createStore, reconcile } from "solid-js/store";

export type HomeRoute = {
  type: "home";
  prompt?: string;
  location?: string;
};

export type SessionRoute = {
  type: "session";
  sessionId: string;
  prompt?: string;
};

export type PluginRoute = {
  type: "plugin";
  id: string;
  name: string;
  data?: Record<string, unknown>;
};

export type Route = HomeRoute | SessionRoute | PluginRoute;

export interface RouteContextValue {
  readonly data: Route;
  navigate(route: Route): void;
}

const RouteContext = createContext<RouteContextValue>();

/** Validate a route received from startup/runtime data before it enters the route store. */
export function parseInitialRoute(value: unknown): Route | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("type" in value)) return;
  if (value.type === "home") {
    return {
      type: "home",
      ...("prompt" in value && typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
      ...("location" in value && typeof value.location === "string" ? { location: value.location } : {}),
    };
  }
  if (value.type === "session" && "sessionId" in value && typeof value.sessionId === "string") {
    return {
      type: "session",
      sessionId: value.sessionId,
      ...("prompt" in value && typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    };
  }
  if (
    value.type === "plugin" &&
    "id" in value &&
    typeof value.id === "string" &&
    "name" in value &&
    typeof value.name === "string"
  ) {
    const data =
      "data" in value && typeof value.data === "object" && value.data !== null && !Array.isArray(value.data)
        ? (value.data as Record<string, unknown>)
        : undefined;
    return data
      ? { type: "plugin", id: value.id, name: value.name, data }
      : { type: "plugin", id: value.id, name: value.name };
  }
}

export function RouteProvider(props: ParentProps<{ initialRoute?: unknown }>) {
  const [store, setStore] = createStore<Route>(parseInitialRoute(props.initialRoute) ?? { type: "home" });
  const value: RouteContextValue = {
    get data() {
      return store;
    },
    navigate(route) {
      setStore(reconcile(route));
    },
  };

  return <RouteContext.Provider value={value}>{props.children}</RouteContext.Provider>;
}

export function useRoute(): RouteContextValue {
  const value = useContext(RouteContext);
  if (!value) throw new Error("useRoute must be used inside RouteProvider");
  return value;
}

export function useRouteData<T extends Route["type"]>(type: T): Extract<Route, { type: T }> {
  const route = useRoute();
  if (route.data.type !== type) throw new Error(`Expected route ${type}, received ${route.data.type}`);
  return route.data as Extract<Route, { type: T }>;
}
