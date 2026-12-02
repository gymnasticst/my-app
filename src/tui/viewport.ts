import type { SessionMessage, ToolStatus } from "../core/session/model.js";
import { displayWidth, stripAnsi, truncate, wrapText } from "../util/text.js";
import type { Theme, ThemeColors } from "./themes.js";

export type TranscriptRowKind = "message-header" | "content" | "reasoning" | "tool-group" | "tool" | "tool-detail" | "tool-output" | "file" | "image" | "metadata" | "error";

export interface ViewLine {
  /** Semantic row identity and ownership, retained through rendering. */
  id?: string;
  kind?: TranscriptRowKind;
  messageId?: string;
  role?: "user" | "assistant";
  partId?: string;
  status?: ToolStatus;
  text: string;
  color?: string;
  dim?: boolean;
  bold?: boolean;
  italic?: boolean;
  background?: string;
}

export interface TranscriptOptions {
  width: number;
  theme: Theme;
  expanded: boolean;
  showReasoning: boolean;
  streaming?: boolean;
  now?: number;
  markdown?: "source" | "rendered";
  verbosity?: "low" | "medium" | "high";
  grouping?: "auto" | "none";
  imagePreview?: boolean;
  tps?: boolean;
  diffStyle?: "unified" | "compact";
  diffWrap?: boolean;
}

function sanitize(text: string): string {
  return stripAnsi(text)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function pushWrapped(lines: ViewLine[], text: string, width: number, style: Omit<ViewLine, "text">, prefix = ""): void {
  const contentWidth = Math.max(10, width - displayWidth(prefix));
  for (const raw of sanitize(text).split("\n")) {
    const wrapped = wrapText(raw, contentWidth);
    for (const part of wrapped) {
      lines.push({ text: truncate(prefix + part, width), ...style });
    }
  }
}

function outputLines(
  lines: ViewLine[],
  output: string,
  width: number,
  theme: ThemeColors,
  limit: number,
  options: { wrap?: boolean; compactDiff?: boolean; kind?: TranscriptRowKind; partId?: string } = {},
): void {
  let all = sanitize(output).replace(/\n+$/, "").split("\n");
  if (options.compactDiff) {
    let inDiff = false;
    all = all.filter((line) => {
      if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("@@")) inDiff = true;
      if (inDiff && line.startsWith(" ")) return false;
      return true;
    });
  }
  const shown = all.slice(0, limit);
  for (const line of shown) {
    if (options.wrap === false) lines.push({ text: truncate("  │ " + line, width), color: theme.muted, kind: options.kind ?? "tool-output", partId: options.partId });
    else pushWrapped(lines, line, width, { color: theme.muted, kind: options.kind ?? "tool-output", partId: options.partId }, "  │ ");
  }
  if (all.length > shown.length) {
    lines.push({ text: truncate(`  … ${all.length - shown.length} more lines (ctrl+e)`, width), color: theme.dim });
  }
}

function toolSummary(part: Extract<SessionMessage["parts"][number], { type: "tool" }>): string {
  const input = (part.input ?? {}) as Record<string, unknown>;
  switch (part.name) {
    case "bash":
      return String(input.command ?? "").slice(0, 120);
    case "read":
    case "write":
    case "edit":
      return String(input.filePath ?? "");
    case "glob":
    case "grep":
      return String(input.pattern ?? "");
    case "webfetch":
      return String(input.url ?? "");
    case "task":
      return String(input.description ?? "");
    case "todo":
      return Array.isArray(input.todos) ? `${input.todos.length} tasks` : "";
    default:
      return part.title && part.title !== part.name ? part.title : "";
  }
}

const STATUS_ICON: Record<string, string> = {
  pending: "○",
  running: "◐",
  completed: "✓",
  error: "✗",
  denied: "⊘",
};

export function buildTranscript(messages: SessionMessage[], options: TranscriptOptions): ViewLine[] {
  const { width, expanded, showReasoning } = options;
  const theme = options.theme.colors;
  const lines: ViewLine[] = [];
  const toolOutputLimit = expanded ? 60 : options.verbosity === "low" ? 1 : options.verbosity === "high" ? 24 : 6;

  for (const message of messages) {
    const messageStart = lines.length;
    if (message.role === "user") {
      lines.push({ text: "", color: theme.text });
      const delivery = message.deliveryStatus;
      lines.push({
        text: truncate(`› You${delivery ? ` · ${delivery}` : ""}`, width),
        color: delivery === "queued" ? theme.warning : theme.user,
        bold: true,
        kind: "message-header",
      });
      for (const part of message.parts) {
        if (part.type === "text") {
          pushWrapped(lines, part.text.trim(), width, { color: theme.text }, "  ");
        } else if (part.type === "file") {
          const label = part.error ? `@${part.path} — ${part.error}` : `@${part.path} attached`;
          lines.push({ text: truncate(`  ${label}`, width), color: part.error ? theme.warning : theme.dim, kind: "file" });
        } else if (part.type === "image" && options.imagePreview) {
          const label = part.path ? `image · ${part.path}` : `image · ${part.mediaType}`;
          lines.push({ text: truncate(`  ▧ ${label}`, width), color: theme.dim, kind: "image" });
        }
      }
      for (let index = messageStart; index < lines.length; index++) {
        lines[index]!.messageId = message.id;
        lines[index]!.role = message.role;
      }
      continue;
    }

    lines.push({ text: "", color: theme.text });
    const header = `◆ ${message.agent ?? "CodeAgent"}${message.model ? ` · ${message.model}` : ""}`;
    lines.push({
      text: truncate(header, width),
      color: theme.assistant,
      bold: true,
      kind: "message-header",
    });

    for (let partIndex = 0; partIndex < message.parts.length; partIndex++) {
      const part = message.parts[partIndex]!;
      if (
        options.grouping !== "none" &&
        part.type === "tool" &&
        ["read", "list", "glob", "grep"].includes(part.name) &&
        part.status === "completed"
      ) {
        const group: Extract<SessionMessage["parts"][number], { type: "tool" }>[] = [part];
        let cursor = partIndex + 1;
        while (cursor < message.parts.length) {
          const candidate = message.parts[cursor]!;
          if (
            candidate.type !== "tool" ||
            !["read", "list", "glob", "grep"].includes(candidate.name) ||
            candidate.status !== "completed"
          ) break;
          group.push(candidate);
          cursor++;
        }
        if (group.length > 1) {
          lines.push({
            text: truncate(`  ◈ ${group.length} file and search operations`, width),
            color: theme.secondary,
            bold: true,
            kind: "tool-group",
          });
          for (const operation of group) {
            const summary = toolSummary(operation);
            lines.push({
              text: truncate(`    ✓ ${operation.name}${summary ? ` ${summary}` : ""}`, width),
              color: theme.success,
              kind: "tool",
              partId: operation.callId,
              status: operation.status,
            });
            if ((expanded || options.verbosity === "high") && operation.output) {
              outputLines(lines, operation.output, width, theme, expanded ? 60 : 24, { kind: "tool-output", partId: operation.callId });
            }
          }
          partIndex = cursor - 1;
          continue;
        }
      }
      if (part.type === "text") {
        if (!part.text.trim()) continue;
        if (options.markdown === "source") {
          pushWrapped(lines, part.text.trim(), width, { color: theme.text }, "  ");
          continue;
        }
        let inCode = false;
        for (const raw of sanitize(part.text).split("\n")) {
          const line = raw.replace(/\s+$/, "");
          if (line.trimStart().startsWith("```")) {
            inCode = !inCode;
            const language = line.trim().slice(3).trim();
            lines.push({ text: truncate(`  ┌─ ${language || "code"}`, width), color: theme.dim });
            continue;
          }
          if (inCode) {
            const wrapped = wrapText(line, Math.max(10, width - 6));
            for (const piece of wrapped) {
              lines.push({ text: truncate(`  │ ${piece}`, width), color: theme.code });
            }
            continue;
          }
          if (!line) {
            lines.push({ text: "" });
            continue;
          }
          const heading = /^(#{1,6})\s+(.*)$/.exec(line);
          if (heading) {
            pushWrapped(lines, heading[2] ?? "", width, { color: theme.accent, bold: true }, "  ");
            continue;
          }
          if (/^[-*]\s+/.test(line)) {
            pushWrapped(lines, `• ${line.replace(/^[-*]\s+/, "")}`, width, { color: theme.text }, "  ");
            continue;
          }
          if (/^\d+\.\s+/.test(line)) {
            pushWrapped(lines, line, width, { color: theme.text }, "  ");
            continue;
          }
          pushWrapped(lines, line, width, { color: theme.text }, "  ");
        }
        continue;
      }

      if (part.type === "reasoning") {
        if (!showReasoning || !part.text.trim()) continue;
        lines.push({ text: truncate("  ~ thinking", width), color: theme.dim, italic: true, kind: "reasoning" });
        const reasoningLines = sanitize(part.text).split("\n").slice(expanded ? -40 : -4);
        for (const line of reasoningLines) {
          pushWrapped(lines, line, width, { color: theme.dim, italic: true, kind: "reasoning" }, "  │ ");
        }
        continue;
      }

      if (part.type === "tool") {
        const icon = STATUS_ICON[part.status] ?? "○";
        const statusColor =
          part.status === "completed"
            ? theme.success
            : part.status === "error"
              ? theme.error
              : part.status === "denied"
                ? theme.warning
                : theme.accent;
        const summary = toolSummary(part);
        const label = `${icon} ${part.name}${summary ? ` ${summary}` : ""}`;
        lines.push({ text: truncate(`  ${label}`, width), color: statusColor, bold: false, kind: "tool", partId: part.callId, status: part.status });
        if (part.status === "running") {
          lines.push({ text: truncate("    running…", width), color: theme.dim, kind: "tool-detail", partId: part.callId, status: part.status });
        }
        if (part.status === "denied") {
          lines.push({ text: truncate("    denied by permission policy", width), color: theme.warning, kind: "tool-detail", partId: part.callId, status: part.status });
        }
        if (part.output && part.status !== "running") {
          const isDiff = typeof part.metadata?.diff === "string";
          outputLines(lines, part.output, width, theme, toolOutputLimit, {
            wrap: !isDiff || options.diffWrap !== false,
            compactDiff: isDiff && options.diffStyle === "compact",
            kind: "tool-output",
            partId: part.callId,
          });
        }
        if (part.status === "error" && part.error) {
          lines.push({ text: truncate(`    ${part.error}`, width), color: theme.error, kind: "error", partId: part.callId, status: part.status });
        }
        continue;
      }
    }

    if (
      options.tps &&
      message.role === "assistant" &&
      message.usage?.output !== undefined &&
      message.completedAt !== undefined
    ) {
      const elapsedSeconds = Math.max(0.001, (message.completedAt - message.createdAt) / 1000);
      const rate = message.usage.output / elapsedSeconds;
      lines.push({
        text: truncate(`  ${Math.round(rate).toLocaleString()} tokens/s · ${message.usage.output.toLocaleString()} output tokens`, width),
        color: theme.dim,
        kind: "metadata",
      });
    }

    if (message.error) {
      lines.push({ text: truncate(`  ⚠ ${message.error}`, width), color: theme.error, kind: "error" });
    }
    for (let index = messageStart; index < lines.length; index++) {
      lines[index]!.messageId = message.id;
      lines[index]!.role = message.role;
    }
  }

  while (lines.length > 1 && lines[lines.length - 1]!.text === "" && lines[lines.length - 2]!.text === "") {
    lines.pop();
  }

  lines.forEach((line, index) => {
    line.id ??= `${line.messageId ?? "transcript"}:${line.partId ?? line.kind ?? "row"}:${index}`;
  });

  if (options.streaming && lines.length) {
    const last = lines[lines.length - 1]!;
    last.text = truncate(`${last.text}▌`, width);
    last.color = last.color ?? theme.text;
  }
  return lines;
}


/** Remove the status glyph already represented by the semantic status label. */
export function stripToolStatusIcon(text: string): string {
  return text.replace(/^\s*[○◐✓✗⊘]\s*/, "") || text;
}

export interface SliceResult {
  lines: ViewLine[];
  above: number;
  below: number;
}

/** Take a window of transcript lines, keeping `offset` lines from the bottom. */
export function sliceTranscript(lines: ViewLine[], height: number, offset: number): SliceResult {
  const visible = Math.max(1, height);
  const maxOffset = Math.max(0, lines.length - visible);
  const clamped = Math.min(Math.max(0, offset), maxOffset);
  const end = lines.length - clamped;
  const start = Math.max(0, end - visible);
  const slice = lines.slice(start, end);
  while (slice.length < visible) slice.push({ text: "" });
  return { lines: slice, above: start, below: lines.length - end };
}

export function wrappedInputLines(text: string, cursor: number, width: number): { lines: string[]; cursorLine: number; cursorColumn: number } {
  const before = text.slice(0, cursor);
  const after = text.slice(cursor);
  const marker = "\u0000";
  const combined = `${before}${marker}${after}`;
  const lines: string[] = [];
  let cursorLine = 0;
  let cursorColumn = 0;
  for (const raw of combined.split("\n")) {
    if (displayWidth(raw.replace(marker, "")) <= width) {
      const markerIndex = raw.indexOf(marker);
      if (markerIndex !== -1) {
        cursorLine = lines.length;
        cursorColumn = displayWidth(raw.slice(0, markerIndex));
      }
      lines.push(raw.replace(marker, ""));
      continue;
    }
    const pieces = wrapText(raw, width);
    let markerSeen = false;
    for (const piece of pieces) {
      if (!markerSeen && piece.includes(marker)) {
        cursorLine = lines.length;
        cursorColumn = displayWidth(piece.slice(0, piece.indexOf(marker)));
        markerSeen = true;
      }
      lines.push(piece.replace(marker, ""));
    }
    if (!markerSeen) {
      cursorLine = lines.length;
      cursorColumn = 0;
    }
  }
  return { lines, cursorLine, cursorColumn };
}
