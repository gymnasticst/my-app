export type HomeRoute = { type: "home" };
export type SessionRoute = { type: "session"; sessionId: string };
export type Route = HomeRoute | SessionRoute;

export interface RouteStore {
  getSnapshot(): Route;
  subscribe(listener: () => void): () => void;
  navigate(route: Route): void;
}

/**
 * Framework-neutral route state shared by the React and future SolidJS shells.
 * The store owns navigation only; session data remains in CodeAgent's backend.
 */
export function createRouteStore(initialRoute: Route = { type: "home" }): RouteStore {
  let current = initialRoute;
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    navigate(route) {
      if (current.type === route.type &&
          (current.type === "home" || (route.type === "session" && current.sessionId === route.sessionId))) {
        return;
      }
      current = route;
      for (const listener of [...listeners]) listener();
    },
  };
}
