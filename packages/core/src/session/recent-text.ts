/**
 * Adapted from OpenCode packages/core/src/session/recent-text.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import type { SessionMessage } from "../../../schema/src/session-message.js";

const TOOL_OUTPUT_MAX_CHARS = 1_250;

/** The verbatim recent-context section retained by a completed summary compaction. */
export const kept = (message: SessionMessage.CompactionCompleted) =>
  typeof message.metadata?.recent === "string" ? message.metadata.recent : "";

/** One message as the recent, verbatim part of a summary shows. */
export const messageToText = (message: SessionMessage.Info): string => {
  switch (message.type) {
    case "compaction":
    case "system":
      return "";
    case "user": {
      const skills =
        message.skills?.flatMap((skill) =>
          skill.text === undefined ? [] : [`[Skill activated: ${skill.name}]\\n${skill.text}`],
        ) ?? [];
      const files =
        message.files?.map((file) => {
          const name = file.name ?? (file.source.type === "uri" ? file.source.uri : "inline attachment");
          return `[Attached ${file.mime}: ${name}]`;
        }) ?? [];
      return [...skills, `[User]: ${message.text}`, ...files].join("\\n");
    }
    case "location-switched":
      return `[User]: The working directory has been changed to ${message.location.directory}.`;
    case "assistant":
      return message.content
        .flatMap((part) => {
          if (part.type === "text") return [`[Assistant]: ${part.text}`];
          if (part.type === "reasoning") return [];
          const input = typeof part.state.input === "string" ? part.state.input : JSON.stringify(part.state.input);
          const call = `[Assistant tool call]: ${part.name}(${input})`;
          if (part.state.status === "completed") {
            return [call, `[Tool result]: ${truncateToolOutput(serializeToolContent(part.state.content))}`];
          }
          if (part.state.status === "error") return [call, `[Tool error]: ${part.state.error.message}`];
          return [call];
        })
        .join("\\n");
    case "synthetic":
      return `[Synthetic context]: ${message.text}`;
    case "skill":
      return `[Skill activated: ${message.name}]\\n${message.text}`;
    case "shell":
      if (message.metadata?.background === true) return "";
      return `[Shell]: ${message.command}\\n${truncateToolOutput(message.output?.output ?? "")}`;
    default:
      return "";
  }
};

/** Truncates tool output by Unicode code points, preserving the beginning. */
export const truncateToolOutput = (value: string) => {
  if (Array.from(value).length <= TOOL_OUTPUT_MAX_CHARS) return value;
  let end = 0;
  let kept = 0;
  for (const char of value) {
    if (kept === TOOL_OUTPUT_MAX_CHARS) break;
    end += char.length;
    kept++;
  }
  return `${value.slice(0, end)}\\n[truncated]`;
};

export const serializeToolContent = (
  content: ReadonlyArray<SessionMessage.ToolStateCompleted["content"][number]>,
) =>
  content
    .map((item) => {
      if (item.type === "text") return item.text;
      return `[Attached ${item.mime}${item.name === undefined ? "" : `: ${item.name}`}]`;
    })
    .join("\\n");
