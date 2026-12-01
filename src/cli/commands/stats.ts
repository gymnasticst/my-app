import { bool, flag, rejectUnknown, type Args } from "../args.js";
import { printError, table, ui } from "../format.js";
import { resolveDirectory } from "../util.js";
import { loadConfig } from "../../core/config/loader.js";
import { SessionStore } from "../../core/session/db.js";
import type { Session } from "../../core/session/model.js";
import { summarizeMessages, summarizeSessions, type UsageSummary } from "../../core/usage/stats.js";
import { formatUsd } from "../../core/usage/pricing.js";
import { CodeAgentError } from "../../util/errors.js";

function tokens(summary: { input: number; output: number }): number {
  return summary.input + summary.output;
}

function summaryLine(summary: UsageSummary): string {
  const unknown = summary.unpricedModels.length ? ` · unpriced: ${summary.unpricedModels.join(", ")}` : "";
  return `${summary.messages} response${summary.messages === 1 ? "" : "s"} · ${summary.input.toLocaleString()} input tokens · ${summary.output.toLocaleString()} output tokens · ${formatUsd(summary.cost)}${unknown}`;
}

function modelRows(summary: UsageSummary): string[][] {
  return summary.byModel.map((model) => [
    model.model,
    model.messages.toString(),
    model.input.toLocaleString(),
    model.output.toLocaleString(),
    model.priced ? formatUsd(model.cost) : "unpriced",
  ]);
}

export async function statsCommand(args: Args): Promise<number> {
  rejectUnknown(args);
  const directory = resolveDirectory(flag(args, "directory"));
  const store = new SessionStore();
  try {
    const priced = loadConfig({ directory }).config.pricing;
    const json = bool(args, "json");
    const all = bool(args, "all");
    const daysFlag = flag(args, "days");
    const days = daysFlag !== undefined ? Number(daysFlag) : undefined;
    if (days !== undefined && (!Number.isFinite(days) || days <= 0)) {
      throw new CodeAgentError("USAGE", "--days must be a positive number of days");
    }
    const cutoff = days !== undefined ? Date.now() - days * 86_400_000 : undefined;

    if (all) {
      let sessions = store.listSessions({ directory, limit: 500 });
      if (cutoff !== undefined) sessions = sessions.filter((session) => session.updatedAt >= cutoff);
      if (!sessions.length) {
        if (json) process.stdout.write(`${JSON.stringify({ sessions: [], total: null })}\n`);
        else process.stdout.write(`${ui.muted("No sessions in this directory.")}\n`);
        return 0;
      }
      const { sessions: entries, total } = summarizeSessions(sessions, (session) => store.listMessages(session.id), priced);
      if (json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              directory,
              total,
              sessions: entries.map(({ session, summary }) => ({
                id: session.id,
                title: session.title,
                updatedAt: session.updatedAt,
                ...summary,
              })),
            },
            null,
            2,
          )}\n`,
        );
        return 0;
      }
      process.stdout.write(
        `${table(
          ["session", "updated", "responses", "tokens", "cost"],
          entries.map(({ session, summary }) => [
            `${session.id.slice(0, 10)} ${session.title.slice(0, 34)}`,
            new Date(session.updatedAt).toISOString().slice(0, 10),
            summary.messages.toString(),
            tokens(summary).toLocaleString(),
            summary.priced ? formatUsd(summary.cost) : "unpriced",
          ]),
        )}\n`,
      );
      process.stdout.write(`\n${ui.bold("Total")} ${summaryLine(total)}\n`);
      return 0;
    }

    const target = args.positionals[0];
    let session: Session | undefined;
    if (target) {
      session = store.getSession(target) ?? store.listSessions({ directory, limit: 500 }).find((entry) => entry.id.startsWith(target));
      if (!session) throw new CodeAgentError("SESSION", `No session matching "${target}".`, { hint: "Run `ferro sessions` to list them." });
    } else {
      session = store.latestSession(directory);
    }
    if (!session) {
      if (json) process.stdout.write(`${JSON.stringify({ session: null, summary: null })}\n`);
      else process.stdout.write(`${ui.muted("No sessions in this directory yet.")}\n`);
      return 0;
    }
    const summary = summarizeMessages(store.listMessages(session.id), priced);
    if (json) {
      process.stdout.write(
        `${JSON.stringify({ session: { id: session.id, title: session.title, model: session.model }, summary }, null, 2)}\n`,
      );
      return 0;
    }
    process.stdout.write(`${ui.bold(session.title)} ${ui.muted(session.id)}\n`);
    if (!summary.byModel.length) {
      process.stdout.write(`${ui.muted("No model usage recorded in this session.")}\n`);
      return 0;
    }
    process.stdout.write(
      `${table(["model", "responses", "input", "output", "cost"], modelRows(summary))}\n`,
    );
    process.stdout.write(`\n${summaryLine(summary)}\n`);
    if (!summary.priced) {
      process.stdout.write(`${ui.muted("Some models have no published price; set `pricing` in ferro.json to fill the cost in.")}\n`);
    }
    return 0;
  } catch (error) {
    printError(error);
    return 1;
  } finally {
    store.close();
  }
}

export function formatUsageForFooter(summary: UsageSummary): string {
  return `${summary.input + summary.output} tok · ${formatUsd(summary.cost)}`;
}
