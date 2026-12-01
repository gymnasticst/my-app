import { resolve } from "node:path";
import { bool, flag, flagList, rejectUnknown, type Args } from "../args.js";
import { ui } from "../format.js";
import { resolveDirectory } from "../util.js";
import { askLine } from "../prompt.js";
import { loadConfig } from "../../core/config/loader.js";
import { findCommand, loadCommands, renderCommand } from "../../core/commands/loader.js";
import { AgentRuntime, type AgentEvent } from "../../core/agent/runtime.js";
import { SessionStore } from "../../core/session/db.js";
import type { AskHandler } from "../../core/permission/engine.js";
import { errorMessage, CodeAgentError } from "../../util/errors.js";

export async function runCommand(args: Args): Promise<number> {
  rejectUnknown(args);
  const directory = resolveDirectory(flag(args, "directory"));
  process.chdir(directory);
  const loaded = loadConfig({ directory });
  const store = new SessionStore();
  let model = flag(args, "model");
  let agent = flag(args, "agent");
  const images = flagList(args, "image");
  let sessionId = flag(args, "session");
  if (bool(args, "continue") && !sessionId) {
    const latest = store.latestSession(directory);
    if (latest) sessionId = latest.id;
    else process.stderr.write(`${ui.muted("No previous session in this directory; starting a new one.")}\n`);
  }
  const argumentText = [args.positionals.join(" "), flag(args, "prompt") ?? ""].filter(Boolean).join(" ").trim();
  let prompt = argumentText;
  const commandName = flag(args, "command");
  if (commandName) {
    const commands = loadCommands(directory);
    const command = findCommand(commands, commandName);
    if (!command) {
      store.close();
      const available = commands.map((entry) => entry.name).join(", ") || "none";
      throw new CodeAgentError("USAGE", `Unknown command "${commandName}". Available commands: ${available}.`, {
        hint: "Add .md files under .ferro/commands/ or run `ferro commands`.",
      });
    }
    prompt = renderCommand(command, argumentText);
    agent = command.agent ?? agent;
    model = command.model ?? model;
  }
  if (!prompt && !images.length) {
    store.close();
    throw new CodeAgentError("USAGE", "Nothing to do: pass a prompt, e.g. `ferro run \"fix the failing tests\"`.", {
      hint: "Use `ferro` for the interactive TUI.",
    });
  }

  const autoApprove = bool(args, "yes");
  const interactive = Boolean(process.stdin.isTTY) && !autoApprove;
  const ask: AskHandler | undefined = interactive
    ? async (request) => {
        process.stderr.write(
          `\n${ui.warning("permission")} ${request.title}\n${ui.dim(request.resource.slice(0, 400))}\n`,
        );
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
    store,
    ask,
    autoApprove,
    approvals: new Set(),
    onEvent: (event) => renderEvent(event, { json: bool(args, "json"), streamed: { value: false } }),
  });

  const controller = new AbortController();
  let interrupted = false;
  const onSigint = () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    process.stderr.write(`\n${ui.muted("Stopping… (press Ctrl+C again to exit)")}\n`);
    controller.abort();
  };
  process.on("SIGINT", onSigint);

  const json = bool(args, "json");
  try {
    const sandbox = bool(args, "sandbox") || bool(args, "sandbox-network") ? true : undefined;
    const result = await runtime.run({
      prompt,
      sessionId,
      agent,
      model,
      images,
      signal: controller.signal,
      sandbox,
      sandboxNetwork: bool(args, "sandbox-network") ? true : undefined,
    });
    if (json) {
      process.stdout.write(
        `${JSON.stringify({
          type: "result",
          sessionId: result.sessionId,
          messageId: result.messageId,
          text: result.text,
          error: result.error ?? null,
          usage: result.usage ?? null,
        })}\n`,
      );
    } else if (process.stdout.isTTY && result.text) {
      process.stdout.write("\n");
    }
    if (result.error) {
      if (!json) process.stderr.write(`${ui.error("error:")} ${result.error}\n`);
      return interrupted ? 130 : 1;
    }
    if (!json) {
      process.stderr.write(
        `${ui.muted(`session ${result.sessionId} · ${result.session ? "resume with: ferro run -s " + result.sessionId : ""}`)}\n`,
      );
    }
    return 0;
  } finally {
    process.off("SIGINT", onSigint);
    await runtime.close();
  }
}

function renderEvent(event: AgentEvent, options: { json: boolean; streamed: { value: boolean } }): void {
  if (options.json) {
    if (event.type === "text.delta") {
      process.stdout.write(`${JSON.stringify({ type: "text", delta: event.delta })}\n`);
    } else if (event.type === "tool.started") {
      process.stdout.write(`${JSON.stringify({ type: "tool", name: event.part.name, status: "started", title: event.part.title ?? null })}\n`);
    } else if (event.type === "tool.updated") {
      process.stdout.write(
        `${JSON.stringify({ type: "tool", name: event.part.name, status: event.part.status, title: event.part.title ?? null })}\n`,
      );
    } else if (event.type === "error") {
      process.stdout.write(`${JSON.stringify({ type: "error", error: event.error, code: event.code ?? null })}\n`);
    } else if (event.type === "session.created") {
      process.stdout.write(`${JSON.stringify({ type: "session", sessionId: event.sessionId })}\n`);
    }
    return;
  }
  switch (event.type) {
    case "text.delta":
      options.streamed.value = true;
      process.stdout.write(event.delta);
      break;
    case "tool.started":
      process.stderr.write(`${ui.accent("⚒")} ${ui.bold(event.part.name)} ${ui.muted(describeTool(event.part.name, event.part.input))}\n`);
      break;
    case "tool.updated": {
      const symbol = event.part.status === "completed" ? ui.success("✓") : event.part.status === "denied" ? ui.warning("⊘") : ui.error("✗");
      process.stderr.write(`${symbol} ${ui.muted(event.part.name)} ${ui.dim(event.part.title ?? "")}\n`);
      break;
    }
    case "error":
      process.stderr.write(`${ui.error("error:")} ${event.error}\n`);
      break;
    case "session.created":
      process.stderr.write(`${ui.muted(`session ${event.sessionId}`)}\n`);
      break;
    default:
      break;
  }
}

export function describeTool(name: string, input: unknown): string {
  const data = (input ?? {}) as Record<string, unknown>;
  if (name === "bash") return String(data.command ?? "").slice(0, 120);
  if (name === "read" || name === "write" || name === "edit") return String(data.filePath ?? "");
  if (name === "grep") return String(data.pattern ?? "");
  if (name === "glob") return String(data.pattern ?? "");
  if (name === "webfetch") return String(data.url ?? "");
  if (name === "task") return String(data.description ?? "");
  return Object.keys(data).length ? JSON.stringify(data).slice(0, 100) : "";
}

export function resolveProjectFile(directory: string, path: string): string {
  return resolve(directory, path);
}
