import { existsSync, statSync } from "node:fs";
import { z } from "zod";
import { defineTool, type Tool, type ToolResult } from "./types.js";
import { ToolError } from "./tool-error.js";
import { isWithinDirectory, resolveInDirectory } from "./path-utils.js";
import { runCommand } from "../../util/process.js";
import { sandboxCommand } from "../../util/sandbox.js";
import { formatDuration, truncateMiddle } from "../../util/text.js";
import { AbortedError } from "../../util/errors.js";

const DEFAULT_TIMEOUT = 120_000;
const MAX_TIMEOUT = 900_000;

export const bashTool: Tool = defineTool({
  name: "bash",
  description:
    "Run a shell command in the project directory and return stdout, stderr and the exit code. Use it for builds, tests, git and project scripts. Long output is truncated. Commands are killed on timeout or abort.",
  schema: z.object({
    command: z.string().min(1).describe("Shell command to execute"),
    description: z.string().optional().describe("Short human-readable description of what the command does"),
    timeout: z.number().int().min(1000).max(MAX_TIMEOUT).optional().describe("Timeout in milliseconds (default 120000)"),
    workdir: z.string().optional().describe("Working directory relative to the project root"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const cwd = resolveInDirectory(context.directory, input.workdir ?? ".");
    if (!isWithinDirectory(context.directory, cwd)) {
      const external = await context.permissions.ensure({
        sessionId: context.sessionId,
        action: "external_directory",
        resource: cwd,
        title: `Run a command outside the project: ${cwd}`,
      });
      if (!external.allowed) {
        return { title: "bash", output: `Permission denied: working outside ${context.directory} is not allowed.`, isError: true, denied: true };
      }
    }
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new ToolError(`Working directory not found: ${input.workdir ?? "."}`);
    }
    const approval = await context.permissions.ensure({
      sessionId: context.sessionId,
      action: "bash",
      resource: input.command,
      title: input.description ?? `Run: ${input.command}`,
      details: input.command,
    });
    if (!approval.allowed) {
      return {
        title: input.description ?? input.command,
        output: `Permission denied: the command was not executed.\n${input.command}`,
        isError: true,
        denied: true,
      };
    }

    const timeout = Math.min(input.timeout ?? DEFAULT_TIMEOUT, MAX_TIMEOUT);
    const execution = context.sandbox
      ? await sandboxCommand(input.command, cwd, context.sandboxNetwork ?? false)
      : { command: input.command, cwd, env: undefined, inheritEnv: true as const };
    const result = await runCommand({
      command: execution.command,
      cwd: execution.cwd,
      env: execution.env,
      inheritEnv: execution.inheritEnv,
      timeoutMs: timeout,
      signal: context.signal,
      onData: context.onOutput,
    });
    if (result.aborted) throw new AbortedError("Command aborted");

    const sections: string[] = [`$ ${input.command}`];
    if (result.stdout.trim()) sections.push(result.stdout.trimEnd());
    if (result.stderr.trim()) sections.push(`[stderr]\n${result.stderr.trimEnd()}`);
    if (!result.stdout.trim() && !result.stderr.trim()) sections.push("(no output)");
    const status: string[] = [];
    if (result.timedOut) status.push(`timed out after ${formatDuration(timeout)}`);
    if (result.exitCode !== null) status.push(`exit code ${result.exitCode}`);
    if (result.signal) status.push(`signal ${result.signal}`);
    if (result.truncated) status.push("output truncated");
    status.push(formatDuration(result.durationMs));
    sections.push(`[${status.join(", ")}]`);

    context.logger.info("bash executed", {
      command: input.command,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
    });

    return {
      title: input.description?.trim() || input.command.length > 72 ? `${(input.description || input.command).slice(0, 71)}…` : input.description || input.command,
      output: truncateMiddle(sections.join("\n\n"), 40_000),
      isError: result.exitCode !== 0 || result.timedOut || Boolean(result.signal),
      metadata: {
        exitCode: result.exitCode,
        signal: result.signal,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        truncated: result.truncated,
      },
    };
  },
});
