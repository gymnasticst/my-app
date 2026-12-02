import assert from "node:assert/strict";
import test from "node:test";
import { createRouteStore } from "../src/tui/controllers/route-store.js";

test("route store starts at the requested route", () => {
  const store = createRouteStore({ type: "session", sessionId: "s-1" });
  assert.deepEqual(store.getSnapshot(), { type: "session", sessionId: "s-1" });
});

test("navigation notifies subscribers with the new route", () => {
  const store = createRouteStore();
  const seen: string[] = [];
  const unsubscribe = store.subscribe(() => seen.push(store.getSnapshot().type));
  store.navigate({ type: "session", sessionId: "s-2" });
  store.navigate({ type: "home" });
  unsubscribe();
  store.navigate({ type: "session", sessionId: "s-3" });
  assert.deepEqual(seen, ["session", "home"]);
});

test("navigating to the current route does not notify subscribers", () => {
  const store = createRouteStore({ type: "session", sessionId: "same" });
  let notifications = 0;
  store.subscribe(() => notifications++);
  store.navigate({ type: "session", sessionId: "same" });
  assert.equal(notifications, 0);
});

test("switching session IDs is a route change", () => {
  const store = createRouteStore({ type: "session", sessionId: "one" });
  let notifications = 0;
  store.subscribe(() => notifications++);
  store.navigate({ type: "session", sessionId: "two" });
  assert.equal(notifications, 1);
  assert.deepEqual(store.getSnapshot(), { type: "session", sessionId: "two" });
});
