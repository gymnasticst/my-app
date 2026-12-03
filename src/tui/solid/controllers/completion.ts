import { walkFiles } from "../../../core/tools/path-utils.js";
import { parseFileLineRange } from "../../prompt/parse.js";

function fuzzyScore(candidate: string, query: string): number | undefined {
  const value = candidate.toLowerCase();
  const needle = query.toLowerCase();
  if (!needle) return 0;
  let cursor = 0;
  let score = 0;
  let previous = -2;
  for (const character of needle) {
    const index = value.indexOf(character, cursor);
    if (index < 0) return undefined;
    const gap = index - previous - 1;
    score += gap * 4;
    if (index === 0 || /[\\/._-]/.test(value[index - 1] ?? "")) score -= 3;
    if (index === previous + 1) score -= 2;
    previous = index;
    cursor = index + 1;
  }
  if (value.startsWith(needle)) score -= 12;
  return score;
}

function rankMatches(items: readonly string[], query: string): string[] {
  return items
    .map((item) => ({ item, score: fuzzyScore(item, query) }))
    .filter((entry): entry is { item: string; score: number } => entry.score !== undefined)
    .sort((left, right) => left.score - right.score || left.item.localeCompare(right.item))
    .map((entry) => entry.item);
}

export interface CompletionState {
  start: number;
  end: number;
  items: string[];
  index: number;
  kind: "file" | "command";
}

export const SLASH_COMMANDS = [
  "/new", "/clear", "/sessions", "/resume", "/model", "/models", "/agent",
  "/theme", "/themes", "/settings", "/providers", "/connect", "/mcp", "/tools",
  "/status", "/git", "/diffs", "/worktrees", "/usage", "/stats", "/timeline",
  "/undo", "/redo", "/editor", "/rename", "/delete", "/export", "/disconnect",
  "/init", "/reasoning", "/thinking", "/expand", "/details", "/image",
  "/commands", "/btw", "/goal", "/fork", "/help", "/quit", "/exit",
];

export function createCompletionController(
  directory: string,
  fileCommands: readonly { name: string }[],
  agentNames: readonly string[] = [],
) {
  let fileCache: ReturnType<typeof walkFiles> | undefined;

  const files = () => {
    try {
      fileCache ??= walkFiles(directory, { maxFiles: 3000 });
    } catch {
      fileCache = [];
    }
    return fileCache;
  };

  const compute = (value: string, cursor: number): CompletionState | undefined => {
    const before = value.slice(0, cursor);
    const mention = /(^|\s)(@[^\s]*)$/.exec(before);
    if (mention) {
      const token = mention[2] ?? "";
      const rawQuery = token.slice(1);
      const parsed = parseFileLineRange(rawQuery);
      const query = parsed.base.toLowerCase();
      const lineRangeSuffix = rawQuery.slice(parsed.base.length);
      const items = [
        ...(lineRangeSuffix ? [] : agentNames.map((name) => "@" + name)),
        ...files().map((file) => "@" + file.relative + lineRangeSuffix),
      ].filter((entry) => fuzzyScore(entry.slice(1).split("#", 1)[0] ?? "", query) !== undefined);
      const ranked = rankMatches([...new Set(items)], query).slice(0, 60);
      if (ranked.length) return { start: cursor - token.length, end: cursor, items: ranked, index: 0, kind: "file" };
    }

    const imageArgument = /^\/image\s+([^\s]*)$/.exec(before);
    if (imageArgument) {
      const token = imageArgument[1] ?? "";
      const query = token.toLowerCase();
      const items = files()
        .map((file) => file.relative)
        .filter((path) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(path));
      const ranked = rankMatches(items, query).slice(0, 60);
      if (ranked.length) return { start: cursor - token.length, end: cursor, items: ranked, index: 0, kind: "file" };
    }

    if (value.startsWith("/") && !before.includes(" ")) {
      const all = [
        ...SLASH_COMMANDS.map((name) => ({ name })),
        ...fileCommands.map((command) => ({ name: "/" + command.name })),
      ];
      const items = rankMatches([...new Set(all.map((command) => command.name))], before);
      if (items.length) return { start: 0, end: before.length, items: items.slice(0, 60), index: 0, kind: "command" };
    }
    return undefined;
  };

  return {
    compute,
    invalidate() {
      fileCache = undefined;
    },
  };
}
