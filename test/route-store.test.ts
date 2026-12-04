import assert from "node:assert/strict";
import test from "node:test";
import { parseInitialRoute } from "../src/tui/solid/context/route.js";

test("route provider validates home and session startup routes", () => {
  assert.deepEqual(parseInitialRoute({ type: "home", prompt: "fix tests", location: "/repo" }), {
    type: "home",
    prompt: "fix tests",
    location: "/repo",
  });
  assert.deepEqual(parseInitialRoute({ type: "session", sessionId: "s-1", prompt: "continue" }), {
    type: "session",
    sessionId: "s-1",
    prompt: "continue",
  });
});

test("route provider preserves plugin route metadata and rejects malformed routes", () => {
  assert.deepEqual(parseInitialRoute({
    type: "plugin",
    id: "plugin.example",
    name: "Example",
    data: { tab: "logs" },
  }), {
    type: "plugin",
    id: "plugin.example",
    name: "Example",
    data: { tab: "logs" },
  });
  assert.equal(parseInitialRoute({ type: "session", sessionId: 42 }), undefined);
  assert.equal(parseInitialRoute({ type: "plugin", id: "missing-name" }), undefined);
  assert.equal(parseInitialRoute(null), undefined);
});
