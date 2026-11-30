import stringWidth from "string-width";

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

export function displayWidth(text: string): number {
  return stringWidth(stripAnsi(text));
}

export function truncate(text: string, max: number, marker = "…"): string {
  if (max <= 0) return "";
  if (displayWidth(text) <= max) return text;
  let out = "";
  for (const char of text) {
    if (displayWidth(out + char) > max - displayWidth(marker)) break;
    out += char;
  }
  return out + marker;
}

export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max < 40) return text.slice(0, max);
  const half = Math.floor((max - 20) / 2);
  return `${text.slice(0, half)}\n… ${text.length - half * 2} chars omitted …\n${text.slice(-half)}`;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.6);
}

/** Wrap text to a display width, preserving explicit newlines and indentation. */
export function wrapText(text: string, width: number): string[] {
  if (width <= 0) return [text];
  const out: string[] = [];
  for (const rawLine of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.replace(/\t/g, "  ");
    if (line === "") {
      out.push("");
      continue;
    }
    let current = "";
    let currentWidth = 0;
    for (const char of line) {
      const w = stringWidth(char);
      if (currentWidth + w > width && current !== "") {
        out.push(current);
        current = "";
        currentWidth = 0;
      }
      current += char;
      currentWidth += w;
    }
    out.push(current);
  }
  return out;
}

export function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  return `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function safeJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

export function maskSecret(secret: string): string {
  if (secret.length <= 8) return "••••";
  return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}
