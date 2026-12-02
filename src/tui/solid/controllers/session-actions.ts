import type { Setter } from "solid-js";
import type { SessionContextValue } from "../context/session.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sessionToJson, sessionToMarkdown } from "../../../core/session/export.js";

export interface TuiSessionActionsOptions {
  session: SessionContextValue;
  directory: string;
  setError: Setter<string | undefined>;
  setNotice: Setter<string | undefined>;
}

export function createTuiSessionActions(options: TuiSessionActionsOptions) {
  const exportSession = (format: "markdown" | "json") => {
    const active = options.session.activeSession;
    if (!active) {
      options.setError("Open a session before exporting it.");
      return;
    }
    try {
      const directory = join(options.directory, ".codeagent", "exports");
      mkdirSync(directory, { recursive: true });
      const safeId = active.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(-24) || "session";
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const extension = format === "json" ? "json" : "md";
      const path = join(directory, "session-" + safeId + "-" + stamp + "." + extension);
      const content = format === "json"
        ? sessionToJson(active, [...options.session.messages])
        : sessionToMarkdown(active, [...options.session.messages]);
      writeFileSync(path, content, { encoding: "utf8", flag: "wx" });
      options.setNotice("Session exported: " + path);
      options.setError(undefined);
    } catch (cause) {
      options.setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return { exportSession };
}
