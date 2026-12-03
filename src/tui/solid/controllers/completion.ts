import { walkFiles } from "../../../core/tools/path-utils.js";
import { parseFileLineRange } from "../../prompt/parse.js";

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
      const items = files()
        .map((file) => "@" + file.relative)
        .filter((entry) => entry.toLowerCase().includes(query))
        .map((entry) => entry + lineRangeSuffix)
        .slice(0, 60);
      if (items.length) return { start: cursor - token.length, end: cursor, items, index: 0, kind: "file" };
    }

    const imageArgument = /^\/image\s+([^\s]*)$/.exec(before);
    if (imageArgument) {
      const token = imageArgument[1] ?? "";
      const query = token.toLowerCase();
      const items = files()
        .map((file) => file.relative)
        .filter((path) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(path) && path.toLowerCase().includes(query))
        .slice(0, 60);
      if (items.length) return { start: cursor - token.length, end: cursor, items, index: 0, kind: "file" };
    }

    if (value.startsWith("/") && !before.includes(" ")) {
      const all = [
        ...SLASH_COMMANDS.map((name) => ({ name })),
        ...fileCommands.map((command) => ({ name: "/" + command.name })),
      ];
      const items = [...new Set(all.filter((command) => command.name.startsWith(before)).map((command) => command.name))];
      if (items.length) return { start: 0, end: before.length, items, index: 0, kind: "command" };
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
