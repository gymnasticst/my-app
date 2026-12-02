import assert from "node:assert/strict";
import test from "node:test";
import { SessionStore } from "../src/core/session/db.js";

test("session tab state survives reads and stays scoped to its project", () => {
  const store = new SessionStore(":memory:");
  try {
    const first = store.createSession({ directory: "/project-a", title: "First" });
    const second = store.createSession({ directory: "/project-a", title: "Second" });
    const other = store.createSession({ directory: "/project-b", title: "Other" });

    store.saveSessionTabs("/project-a", {
      openIds: [first.id, second.id],
      closedIds: [first.id, other.id],
    });

    assert.deepEqual(store.getSessionTabs("/project-a"), {
      openIds: [first.id, second.id],
      closedIds: [],
    });
    assert.deepEqual(store.getSessionTabs("/project-b"), { openIds: [], closedIds: [] });
  } finally {
    store.close();
  }
});

test("session tab state prunes deleted, foreign, duplicate and excess session IDs", () => {
  const store = new SessionStore(":memory:");
  try {
    const sessions = Array.from({ length: 12 }, (_, index) =>
      store.createSession({ directory: "/project", title: "Session " + index }),
    );
    const foreign = store.createSession({ directory: "/elsewhere", title: "Foreign" });

    store.saveSessionTabs("/project", {
      openIds: [foreign.id, ...sessions.map((session) => session.id), sessions[11]!.id],
      closedIds: [sessions[0]!.id, sessions[1]!.id],
    });

    const saved = store.getSessionTabs("/project");
    assert.deepEqual(saved.openIds, sessions.slice(3).map((session) => session.id));
    assert.deepEqual(saved.closedIds, sessions.slice(0, 2).map((session) => session.id));

    store.deleteSession(sessions[5]!.id);
    assert.deepEqual(store.getSessionTabs("/project").openIds, sessions.slice(3).filter((session) => session.id !== sessions[5]!.id).map((session) => session.id));
  } finally {
    store.close();
  }
});
