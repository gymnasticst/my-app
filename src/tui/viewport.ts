import type { SessionMessage } from "../core/session/model.js";
import { displayWidth, stripAnsi, truncate, wrapText } from "../util/text.js";
import type { Theme, ThemeColors } from "./themes.js";

export interface ViewLine {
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

function outputLines(lines: ViewLine[], output: string, width: number, theme: ThemeColors, limit: number): void {
  const all = sanitize(output).replace(/\n+$/, "").split("\n");
  const shown = all.slice(0, limit);
  for (const line of shown) {
    pushWrapped(lines, line, width, { color: theme.muted }, "  │ ");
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
  const toolOutputLimit = expanded ? 60 : 6;

  for (const message of messages) {
    if (message.role === "user") {
      lines.push({ text: "", color: theme.text });
      lines.push({ text: truncate(`› You`, width), color: theme.user, bold: true });
      for (const part of message.parts) {
        if (part.type === "text") {
          pushWrapped(lines, part.text.trim(), width, { color: theme.text }, "  ");
        } else if (part.type === "file") {
          const label = part.error ? `@${part.path} — ${part.error}` : `@${part.path} attached`;
          lines.push({ text: truncate(`  ${label}`, width), color: part.error ? theme.warning : theme.dim });
        }
      }
      continue;
    }

    lines.push({ text: "", color: theme.text });
    const header = `◆ ${message.agent ?? "ferro"}${message.model ? ` · ${message.model}` : ""}`;
    lines.push({
      text: truncate(header, width),
      color: theme.assistant,
      bold: true,
    });

    for (const part of message.parts) {
      if (part.type === "text") {
        if (!part.text.trim()) continue;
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
        lines.push({ text: truncate("  ~ thinking", width), color: theme.dim, italic: true });
        const reasoningLines = sanitize(part.text).split("\n").slice(expanded ? -40 : -4);
        for (const line of reasoningLines) {
          pushWrapped(lines, line, width, { color: theme.dim, italic: true }, "  │ ");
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
        lines.push({ text: truncate(`  ${label}`, width), color: statusColor, bold: false });
        if (part.status === "running") {
          lines.push({ text: truncate("    running…", width), color: theme.dim });
        }
        if (part.status === "denied") {
          lines.push({ text: truncate("    denied by permission policy", width), color: theme.warning });
        }
        if (part.output && part.status !== "running") {
          outputLines(lines, part.output, width, theme, toolOutputLimit);
        }
        if (part.status === "error" && part.error) {
          lines.push({ text: truncate(`    ${part.error}`, width), color: theme.error });
        }
        continue;
      }
    }

    if (message.error) {
      lines.push({ text: truncate(`  ⚠ ${message.error}`, width), color: theme.error });
    }
  }

  while (lines.length > 1 && lines[lines.length - 1]!.text === "" && lines[lines.length - 2]!.text === "") {
    lines.pop();
  }

  if (options.streaming && lines.length) {
    const last = lines[lines.length - 1]!;
    last.text = truncate(`${last.text}▌`, width);
    last.color = last.color ?? theme.text;
  }
  return lines;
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
