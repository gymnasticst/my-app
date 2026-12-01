import { BRAND } from "../brand.js";
import { displayWidth, plural } from "../util/text.js";
import { isCodeAgentError } from "../util/errors.js";

export function colorEnabled(): boolean {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

export function paint(hex: string, text: string, options: { bold?: boolean; dim?: boolean } = {}): string {
  if (!colorEnabled()) return text;
  const [r, g, b] = hexToRgb(hex);
  const codes = ["38;2", r, g, b].join(";");
  let prefix = `\x1b[${codes}m`;
  if (options.bold) prefix += "\x1b[1m";
  if (options.dim) prefix += "\x1b[2m";
  return `${prefix}${text}\x1b[0m`;
}

export const ui = {
  accent: (text: string) => paint(BRAND.palette.accent, text),
  secondary: (text: string) => paint(BRAND.palette.secondary, text),
  muted: (text: string) => paint(BRAND.palette.muted, text),
  dim: (text: string) => paint(BRAND.palette.dim, text, { dim: true }),
  error: (text: string) => paint(BRAND.palette.error, text),
  success: (text: string) => paint(BRAND.palette.success, text),
  warning: (text: string) => paint(BRAND.palette.warning, text),
  bold: (text: string) => (colorEnabled() ? `\x1b[1m${text}\x1b[0m` : text),
  underline: (text: string) => (colorEnabled() ? `\x1b[4m${text}\x1b[0m` : text),
};

export function pad(text: string, width: number): string {
  const diff = width - displayWidth(text);
  return diff > 0 ? text + " ".repeat(diff) : text;
}

export function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    Math.max(displayWidth(header), ...rows.map((row) => displayWidth(row[index] ?? ""))),
  );
  const lines: string[] = [];
  lines.push(headers.map((header, index) => ui.bold(pad(header, widths[index]!))).join("  "));
  lines.push(widths.map((width) => "─".repeat(width)).join("  "));
  for (const row of rows) {
    lines.push(row.map((cell, index) => pad(cell ?? "", widths[index]!)).join("  "));
  }
  return lines.join("\n");
}

export function banner(): string {
  return [ui.accent(BRAND.wordmark[0] ?? ""), ...BRAND.wordmark.slice(1).map((line) => ui.accent(line)), ui.muted(`  ${BRAND.tagline}`)].join("\n");
}

export function printError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${ui.error("ca:")} ${message}\n`);
  if (isCodeAgentError(error) && error.hint) process.stderr.write(`${ui.muted("hint:")} ${error.hint}\n`);
  if (process.env.CODEAGENT_DEBUG && error instanceof Error && error.stack) {
    process.stderr.write(`${ui.dim(error.stack)}\n`);
  }
}

export function bulletList(items: string[]): string {
  return items.map((item) => `  ${ui.muted("•")} ${item}`).join("\n");
}

export function countLabel(count: number, one: string, few: string, many: string): string {
  return `${count} ${plural(count, one, few, many)}`;
}

export function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
