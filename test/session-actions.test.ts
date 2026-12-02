import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Session } from "../src/core/session/model.js";
import type { SessionContextValue } from "../src/tui/solid/context/session.js";
import { createTuiSessionActions } from "../src/tui/solid/controllers/session-actions.js";

test("session export reports missing sessions and writes a Markdown export", () => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-session-export-"));
  let activeSession: Session | undefined;
  let notice: string | undefined;
  let error: string | undefined;
  const session = {
    get activeSession() { return activeSession; },
    messages: [],
  } as unknown as SessionContextValue;
  const actions = createTuiSessionActions({
    session,
    directory,
    setNotice: (value) => { notice = typeof value === "function" ? value(notice) : value; },
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
  });

  try {
    actions.exportSession("markdown");
    assert.equal(error, "Open a session before exporting it.");

    activeSession = {
      id: "session-123",
      title: "Export verification",
      directory,
      createdAt: 0,
      updatedAt: 0,
    };
    actions.exportSession("markdown");

    assert.equal(error, undefined);
    assert.match(notice ?? "", /^Session exported: /);
    const path = (notice ?? "").replace("Session exported: ", "");
    assert.ok(existsSync(path));
    assert.match(readFileSync(path, "utf8"), /CodeAgent session: Export verification/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
