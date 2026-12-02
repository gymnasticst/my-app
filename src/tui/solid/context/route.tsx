/** @jsxImportSource @opentui/solid */
import { createContext, useContext, onCleanup, type JSX, type ParentProps } from "solid-js";
import { createComponent } from "@opentui/solid";
import { createSignal } from "solid-js";
import { createRouteStore, type Route, type RouteStore } from "../../controllers/route-store.js";

export interface RouteContextValue {
  readonly data: Route;
  navigate(route: Route): void;
}

const RouteContext = createContext<RouteContextValue>();

/** SolidJS adapter over the framework-neutral route store used by the active TUI. */
export function RouteProvider(props: ParentProps<{ initialRoute?: Route }>) {
  const store: RouteStore = createRouteStore(props.initialRoute);
  const [data, setData] = createSignal<Route>(store.getSnapshot());
  const unsubscribe = store.subscribe(() => setData(store.getSnapshot()));
  onCleanup(unsubscribe);

  const value: RouteContextValue = {
    get data() {
      return data();
    },
    navigate: store.navigate,
  };

  return createComponent(RouteContext.Provider, { value, get children() { return props.children; } }) as unknown as JSX.Element;
}

export function useRoute(): RouteContextValue {
  const value = useContext(RouteContext);
  if (!value) throw new Error("useRoute must be used inside RouteProvider");
  return value;
}
