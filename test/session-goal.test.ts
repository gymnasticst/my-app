import assert from "node:assert/strict";
import test from "node:test";
import { SessionStore } from "../src/core/session/db.js";

test("session goals persist status changes and are removed with the session", () => {
  const store = new SessionStore(":memory:");
  try {
    const session = store.createSession({ directory: "/project", title: "Goal test" });
    assert.equal(store.getGoal(session.id), undefined);
    const now = Date.now();
    const active = store.setGoal(session.id, {
      objective: "Ship the feature with tests",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    assert.equal(active.objective, "Ship the feature with tests");
    assert.equal(store.getGoal(session.id)?.status, "active");
    const paused = store.setGoal(session.id, { ...active, status: "paused" });
    assert.equal(paused.status, "paused");
    assert.equal(store.getGoal(session.id)?.status, "paused");
    assert.equal(store.clearGoal(session.id), true);
    assert.equal(store.getGoal(session.id), undefined);
    store.setGoal(session.id, { ...active, status: "active" });
    store.deleteSession(session.id);
    assert.equal(store.getGoal(session.id), undefined);
  } finally {
    store.close();
  }
});
