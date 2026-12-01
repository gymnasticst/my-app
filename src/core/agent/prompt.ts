import { BRAND, VERSION } from "../../brand.js";
import type { Config } from "../config/schema.js";
import type { SessionMessage } from "../session/model.js";
import type { ProviderContent, ProviderMessage, ProviderToolCall, ToolDefinition } from "../providers/types.js";
import type { AgentDefinition } from "./agents.js";
import { instructionsPrompt, type InstructionFile } from "../context/instructions.js";
import { estimateTokens, truncateMiddle } from "../../util/text.js";

export interface PromptInput {
  config: Config;
  agent: AgentDefinition;
  modelRef: string;
  directory: string;
  gitText: string;
  instructions: InstructionFile[];
  skills?: string;
}

export function buildSystemPrompt(input: PromptInput): string {
  const { config, agent, modelRef, directory, gitText, instructions } = input;
  const platform = `${process.platform} ${process.arch}`;
  const shell = process.env.SHELL || config.shell || "/bin/bash";
  const date = new Date().toISOString().slice(0, 10);
  const sections: string[] = [];

  sections.push(`# ${BRAND.upper}

You are ${BRAND.name} v${VERSION}, an AI coding agent running in the user's terminal. You are not a chat assistant that suggests code: you act on the project through tools, and every action is visible to the user.`);

  sections.push(`## Session environment
- Working directory: ${directory}
- Agent: ${agent.name} (${agent.description})
- Model: ${modelRef}
- Platform: ${platform}; shell: ${shell}
- Today: ${date}
${config.username ? `- User: ${config.username}\n` : ""}- Git state:
${gitText}`);

  sections.push(`## Tool use
You have tools for reading and searching files, writing and editing them, running shell commands, fetching URLs, maintaining a task list and delegating to subagents.
- Call tools directly. Never print a tool call as prose and never claim you ran something you did not run.
- Read files before editing. Match the exact existing text for edits.
- Prefer small, verifiable steps. After changes, run the relevant build, tests or type check and read the real output.
- Keep a todo list for multi-step work and update it as work completes.
- Respect the permission system: if an action is denied, do not try to bypass it; explain what is needed.
- Do not fabricate data, mock implementations or test results in delivered code. Test fixtures belong in tests.
- When done, summarize: changes, checks run, anything open. Be concise.`);

  sections.push(`## Response style
- Answer in the language of the user's latest message.
- Use short paragraphs and code blocks only when useful. Reference code as path/to/file.ts:line.
- Do not add unnecessary comments or documentation files unless asked.`);

  if (agent.prompt.trim()) sections.push(`## Agent instructions\n\n${agent.prompt.trim()}`);
  const rules = instructionsPrompt(instructions, directory);
  if (rules) sections.push(rules);
  if (input.skills) sections.push(input.skills);

  return sections.join("\n\n");
}

const FILE_CONTENT_LIMIT = 60_000;

function fileContext(
  path: string,
  content: string,
  truncated?: boolean,
  lineRange?: { startLine: number; endLine?: number; totalLines?: number },
): string {
  const lines = lineRange
    ? ' lines="' + lineRange.startLine + "-" + (lineRange.endLine ?? lineRange.startLine) + " of " + (lineRange.totalLines ?? "unknown") + '"'
    : "";
  return "\\n\\n<file path=\"" + path + "\"" + lines + ">\\n" +
    truncateMiddle(content, FILE_CONTENT_LIMIT) + (truncated ? "\\n… (truncated)" : "") + "\\n</file>";
}

export function messageToProviderMessages(message: SessionMessage): ProviderMessage[] {
  const out: ProviderMessage[] = [];
  if (message.role === "user") {
    const parts: ProviderContent[] = [];
    let text = message.parts
      .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    for (const part of message.parts) {
      if (part.type === "file" && typeof part.content === "string") {
        text += fileContext(part.path, part.content, part.truncated, part.lineRange);
      }
    }
    for (const part of message.parts) {
      if (part.type === "image") parts.push({ type: "image", mediaType: part.mediaType, data: part.data });
    }
    if (text.trim()) parts.push({ type: "text", text });
    if (parts.length) out.push({ role: "user", content: parts });
    return out;
  }

  if (message.role !== "assistant") return out;
  const text = message.parts
    .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("");
  const toolParts = message.parts.filter((part): part is Extract<typeof part, { type: "tool" }> => part.type === "tool");
  const toolCalls: ProviderToolCall[] = toolParts.map((part) => ({
    id: part.callId,
    name: part.name,
    input: part.input ?? {},
  }));
  if (!text.trim() && !toolCalls.length) return out;

  out.push({
    role: "assistant",
    content: text.trim() ? [{ type: "text", text }] : [],
    ...(toolCalls.length ? { toolCalls } : {}),
  });
  for (const part of toolParts) {
    const output =
      part.status === "completed"
        ? part.output ?? "(no output)"
        : part.status === "denied"
          ? part.output ?? "Permission denied"
          : part.error ?? part.output ?? "(tool failed)";
    out.push({
      role: "tool",
      content: [{ type: "text", text: output }],
      toolCallId: part.callId,
      toolName: part.name,
      isError: part.status !== "completed",
    });
  }
  return out;
}

export function toProviderMessages(messages: SessionMessage[]): ProviderMessage[] {
  return messages.flatMap(messageToProviderMessages);
}

export function estimateMessagesTokens(messages: ProviderMessage[]): number {
  let total = 0;
  for (const message of messages) {
    for (const part of message.content) {
      total += part.type === "text" ? estimateTokens(part.text) : 800;
    }
    for (const call of message.toolCalls ?? []) {
      total += estimateTokens(JSON.stringify(call.input ?? {})) + 20;
    }
  }
  return total;
}

function groupUnits(messages: ProviderMessage[]): ProviderMessage[][] {
  const units: ProviderMessage[][] = [];
  let index = 0;
  while (index < messages.length) {
    const message = messages[index]!;
    const unit: ProviderMessage[] = [message];
    index++;
    if (message.role === "assistant" && message.toolCalls?.length) {
      while (index < messages.length && messages[index]!.role === "tool") {
        unit.push(messages[index]!);
        index++;
      }
    }
    units.push(unit);
  }
  return units;
}

/**
 * Keep the newest conversation units that fit the model budget. Tool call /
 * result pairs are never split. The most recent user message is always kept.
 */
export function trimToBudget(
  messages: ProviderMessage[],
  budgetTokens: number,
  note = "[Earlier conversation was trimmed to fit the model context.]",
): ProviderMessage[] {
  if (estimateMessagesTokens(messages) <= budgetTokens) return messages;
  const units = groupUnits(messages);
  const kept: ProviderMessage[][] = [];
  let total = 0;
  let lastUser: ProviderMessage[] | undefined;
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i]!;
    const tokens = estimateMessagesTokens(unit);
    const isLastUser = unit[0]!.role === "user";
    if (total + tokens > budgetTokens && kept.length > 0) {
      if (isLastUser) lastUser = unit;
      continue;
    }
    kept.unshift(unit);
    total += tokens;
  }
  if (lastUser && !kept.some((unit) => unit === lastUser)) {
    kept.push(lastUser);
  }
  const flat = kept.flat();
  if (flat.length && flat[0]!.role === "tool") {
    return [{ role: "user", content: [{ type: "text", text: note }] }, ...flat];
  }
  return [{ role: "user", content: [{ type: "text", text: note }] }, ...flat];
}

export function toolDefinitions(tools: { name: string; description: string; parameters: Record<string, unknown> }[]): ToolDefinition[] {
  return tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters }));
}

export function contextBudget(config: Config, contextLimit: number, outputLimit: number): number {
  void config;
  return Math.max(4000, contextLimit - outputLimit - 2000);
}
