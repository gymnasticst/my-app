import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bool, flag, type Args } from "../args.js";
import { table, ui, printError } from "../format.js";
import { resolveDirectory } from "../util.js";
import { confirm } from "../prompt.js";
import { SessionStore } from "../../core/session/db.js";
import { SnapshotStore } from "../../core/session/snapshots.js";
import { sessionToJson, sessionToMarkdown } from "../../core/session/export.js";
import { CodeAgentError } from "../../util/errors.js";
import { formatRelativeTime } from "../../util/text.js";

function resolveSession(store: SessionStore, directory: string, id?: string) {
  if (id && id !== "last") {
    const exact = store.getSession(id);
    if (exact) return exact;
    const matches = store.findSessionsBySuffix(id, directory);
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) {
      throw new CodeAgentError("SESSION", `Session ID suffix "${id}" is ambiguous.`, {
        hint: "Use a longer suffix or the full session ID.",
      });
    }
    return store.requireSession(id);
  }
  const latest = store.latestSession(directory);
  if (!latest) throw new CodeAgentError("SESSION", "No sessions in this directory yet.", { hint: "Run `ca run \"...\"` or `ca`." });
  return latest;
}

export async function sessionsCommand(args: Args): Promise<number> {
  const sub = args.positionals[0] ?? "list";
  const rest = args.positionals.slice(1);
  const directory = resolveDirectory(flag(args, "directory"));
  const store = new SessionStore();
  const snapshots = new SnapshotStore(store);
  try {
    if (sub === "list" || sub === "ls") {
      const sessions = store.listSessions({
        directory,
        allDirectories: bool(args, "all"),
        limit: Number(flag(args, "limit") ?? 30),
        search: rest.join(" ") || undefined,
      });
      if (bool(args, "json")) {
        process.stdout.write(`${JSON.stringify(sessions, null, 2)}\n`);
        return 0;
      }
      if (!sessions.length) {
        process.stdout.write(`${ui.muted("No sessions yet. Start one with `ca` or `ca run \"...\"`.")}\n`);
        return 0;
      }
      const rows = sessions.map((session) => [
        session.id.slice(-10),
        formatRelativeTime(session.updatedAt),
        String(store.countMessages(session.id)),
        session.model ?? "—",
        session.title,
      ]);
      process.stdout.write(`${table(["session", "updated", "msgs", "model", "title"], rows)}\n`);
      return 0;
    }

    if (sub === "show" || sub === "cat") {
      const session = resolveSession(store, directory, rest[0]);
      const messages = store.listMessages(session.id);
      process.stdout.write(sessionToMarkdown(session, messages));
      return 0;
    }

    if (sub === "export") {
      const session = resolveSession(store, directory, rest[0]);
      const format = (flag(args, "format") ?? "md").toLowerCase();
      const messages = store.listMessages(session.id);
      const content = format === "json" ? sessionToJson(session, messages) : sessionToMarkdown(session, messages);
      const output = flag(args, "output");
      if (output) {
        writeFileSync(resolve(directory, output), content, { encoding: "utf8", mode: 0o600 });
        process.stderr.write(`${ui.success("✓")} exported ${session.id} to ${output}\n`);
      } else {
        process.stdout.write(content);
      }
      return 0;
    }

    if (sub === "recover") {
      const sessions = store.listSessions({ directory, limit: 500 });
      const candidates = sessions.flatMap((session) =>
        snapshots.interrupted(session.id).map(({ snapshot, message }) => ({ session, snapshot, message })),
      );
      const snapshotId = rest[0];
      if (!snapshotId) {
        if (!candidates.length) {
          process.stdout.write(ui.muted("No interrupted runs with recoverable checkpoints were found in this project.") + "\n");
          return 0;
        }
        const rows = candidates.map(({ session, snapshot }) => [
          snapshot.id,
          session.id.slice(-10),
          formatRelativeTime(snapshot.createdAt),
          String(snapshot.files.length),
          session.title,
        ]);
        process.stdout.write(table(["checkpoint", "session", "started", "files", "title"], rows) + "\n");
        process.stderr.write(
          ui.warning("warning:") + " only recover after the CodeAgent process that created this checkpoint has stopped. Recovery overwrites current project files with their pre-run versions.\n",
        );
        process.stderr.write(ui.muted("Run: ca sessions recover <checkpoint-id> (add --yes to skip the confirmation).") + "\n");
        return 0;
      }

      const candidate = candidates.find((item) => item.snapshot.id === snapshotId);
      if (!candidate) {
        throw new CodeAgentError("SESSION", "Interrupted checkpoint " + snapshotId + " was not found in " + directory + ".", {
          hint: "Run ca sessions recover to list recoverable checkpoints in the current project.",
        });
      }
      if (!bool(args, "yes")) {
        const accepted = await confirm(
          "Recover checkpoint " + snapshotId + "? This restores " + candidate.snapshot.files.length + " file(s) to their pre-run state and may overwrite edits made after the interruption.",
        );
        if (!accepted) {
          process.stderr.write("Cancelled. No files were changed.\n");
          return 1;
        }
      }
      const result = snapshots.recoverInterrupted(snapshotId);
      const rel = (paths: string[]) => paths.map((file) => file.replace(directory + "/", "")).join("\n  ");
      if (result.restored.length) process.stdout.write(ui.success("restored") + "\n  " + rel(result.restored) + "\n");
      if (result.removed.length) process.stdout.write(ui.warning("removed") + "\n  " + rel(result.removed) + "\n");
      process.stderr.write(ui.success("✓") + " recovered interrupted run " + snapshotId + ". The session transcript was marked as interrupted.\n");
      return 0;
    }

    if (sub === "delete" || sub === "rm") {
      const session = resolveSession(store, directory, rest[0]);
      if (!bool(args, "yes")) {
        const confirmed = await confirm(`Delete session ${session.id} "${session.title}"?`);
        if (!confirmed) {
          process.stderr.write("Cancelled.\n");
          return 1;
        }
      }
      store.deleteSession(session.id);
      snapshots.pruneOrphans(new Set(store.listSessions({ allDirectories: true, limit: 5000 }).map((item) => item.id)));
      process.stderr.write(`${ui.success("✓")} deleted session ${session.id}\n`);
      return 0;
    }

    throw new CodeAgentError("USAGE", `Unknown sessions subcommand: ${sub}`, {
      hint: "Use: ca sessions list | show <id> | delete <id> | export <id> | recover [checkpoint-id]",
    });
  } finally {
    store.close();
  }
}

export async function exportCommand(args: Args): Promise<number> {
  const directory = resolveDirectory(flag(args, "directory"));
  const store = new SessionStore();
  try {
    const session = resolveSession(store, directory, args.positionals[0]);
    const format = (flag(args, "format") ?? "md").toLowerCase();
    if (format !== "md" && format !== "json") {
      throw new CodeAgentError("USAGE", `Unknown export format: ${format}`, { hint: "Use md or json." });
    }
    const content = format === "json" ? sessionToJson(session, store.listMessages(session.id)) : sessionToMarkdown(session, store.listMessages(session.id));
    const output = flag(args, "output");
    if (output) {
      const target = resolve(directory, output);
      if (existsSync(target) && !bool(args, "force")) {
        throw new CodeAgentError("USAGE", `Refusing to overwrite ${output} without --force.`);
      }
      writeFileSync(target, content, "utf8");
      process.stderr.write(`${ui.success("✓")} wrote ${output} (${content.length} bytes)\n`);
    } else {
      process.stdout.write(content);
    }
    return 0;
  } finally {
    store.close();
  }
}

export async function undoCommand(args: Args): Promise<number> {
  return checkpointCommand(args, "undo");
}

export async function redoCommand(args: Args): Promise<number> {
  return checkpointCommand(args, "redo");
}

async function checkpointCommand(args: Args, action: "undo" | "redo"): Promise<number> {
  const directory = resolveDirectory(flag(args, "directory"));
  const store = new SessionStore();
  const snapshots = new SnapshotStore(store);
  try {
    const session = resolveSession(store, directory, args.positionals[0] ?? flag(args, "session"));
    const result = action === "undo" ? snapshots.undo(session.id) : snapshots.redo(session.id);
    const rel = (paths: string[]) => paths.map((path) => path.replace(`${directory}/`, "")).join("\n  ");
    if (result.restored.length) process.stdout.write(`${ui.success("restored")}\n  ${rel(result.restored)}\n`);
    if (result.removed.length) process.stdout.write(`${ui.warning("removed")}\n  ${rel(result.removed)}\n`);
    if (!result.restored.length && !result.removed.length) process.stdout.write(`${ui.muted("Nothing changed.")}\n`);
    process.stderr.write(`${ui.muted(`${action}: ${snapshots.describe(result.snapshot)}`)}\n`);
    return 0;
  } finally {
    store.close();
  }
}

export function sessionHelp(): string {
  return `Usage: ca sessions <list|show|delete|export|recover> [id] [options]

  list                List sessions in the current directory (--all for everything, --limit N)
  show [id|last]      Print a session transcript
  delete <id|last>    Delete a session (--yes to skip confirmation)
  export [id|last]    Export as markdown (--format json, --output file)
  recover             List interrupted runs with active file checkpoints
  recover <checkpoint-id>  Restore pre-run files after explicit confirmation

Options: -d, --directory <dir>  --json  --yes  -o, --output <file>  -f, --format <md|json>`;
}

export { printError };
