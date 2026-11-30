import { bool, flag, rejectUnknown, type Args } from "../args.js";
import { ui } from "../format.js";
import { resolveDirectory } from "../util.js";
import { askLine } from "../prompt.js";
import { loadConfig } from "../../core/config/loader.js";
import { AgentRuntime } from "../../core/agent/runtime.js";
import type { AskHandler } from "../../core/permission/engine.js";
import { sessionToMarkdown } from "../../core/session/export.js";

export const INIT_PROMPT = `Analyze this repository and create or update AGENTS.md at the project root.

Include, based on real evidence from the code:
1. What the project is and its stack.
2. The exact commands to install, build, test and lint (read package.json, Makefile, CI config, etc.).
3. Architecture: key directories, entry points and data flow.
4. Conventions a new contributor must follow (formatting, naming, error handling, tests).
5. Anything an AI agent must not do (generated files, destructive commands, secrets).

Keep it concise and factual. Do not invent commands: verify them by inspecting the project. If AGENTS.md exists, preserve correct content and improve it.`;

export async function initCommand(args: Args): Promise<number> {
  rejectUnknown(args);
  const directory = resolveDirectory(flag(args, "directory"));
  process.chdir(directory);
  const loaded = loadConfig({ directory });
  const autoApprove = bool(args, "yes");
  const ask: AskHandler | undefined =
    process.stdin.isTTY && !autoApprove
      ? async (request) => {
          process.stderr.write(`\n${ui.warning("permission")} ${request.title}\n`);
          const answer = (await askLine("Allow? [y]es / [a]lways / [N]o ")).toLowerCase();
          if (answer === "a" || answer === "always") return "always";
          if (answer === "y" || answer === "yes") return "allow";
          return "deny";
        }
      : undefined;

  const runtime = await AgentRuntime.create({
    loaded,
    config: loaded.config,
    directory,
    ask,
    autoApprove,
    approvals: new Set(),
  });
  const controller = new AbortController();
  const onSigint = () => controller.abort();
  process.on("SIGINT", onSigint);
  process.stderr.write(`${ui.muted("Analyzing the project and writing AGENTS.md…")}\n`);
  try {
    const result = await runtime.run({
      prompt: INIT_PROMPT,
      agent: "build",
      model: flag(args, "model"),
      signal: controller.signal,
    });
    process.stderr.write(`\n${ui.success("✓")} ${result.error ? `stopped: ${result.error}` : "AGENTS.md is ready"}\n`);
    if (result.error) return 1;
    process.stderr.write(`${ui.muted(`session ${result.sessionId}`)}\n`);
    void sessionToMarkdown;
    return 0;
  } finally {
    process.off("SIGINT", onSigint);
    await runtime.close();
  }
}

export function initHelp(): string {
  return `Usage: ferro init [--yes] [--model provider/model]

Asks the agent to inspect the repository and write a factual AGENTS.md with
build/test commands, architecture and conventions. Requires a configured model.`;
}
