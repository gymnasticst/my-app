import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { AgentConfig, Config } from "../config/schema.js";
import { appPaths } from "../../util/paths.js";
import { createLogger } from "../../util/log.js";
import { getGitInfo } from "../../util/git.js";

const log = createLogger("context");

export interface InstructionFile {
  path: string;
  content: string;
}

const MAX_INSTRUCTION_BYTES = 64 * 1024;

function ancestors(directory: string): string[] {
  const chain: string[] = [];
  let current = directory;
  for (;;) {
    chain.push(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return chain.reverse();
}

function readInstruction(path: string): InstructionFile | undefined {
  try {
    if (!existsSync(path)) return undefined;
    const content = readFileSync(path, "utf8");
    return { path, content: content.length > MAX_INSTRUCTION_BYTES ? content.slice(0, MAX_INSTRUCTION_BYTES) : content };
  } catch {
    return undefined;
  }
}

function applyTemplate(content: string, directory: string): string {
  return content.replace(/\{\{directory\}\}/g, directory);
}

function globNameToRegExp(namePart: string): RegExp {
  const escaped = namePart.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  const wildcard = escaped.replace(/\\\*/g, ".*");
  return new RegExp(`^${wildcard}$`);
}

/** Global AGENTS.md, project AGENTS.md files (root to cwd) and config.instructions globs. */
export function loadInstructions(config: Config, directory: string): InstructionFile[] {
  const files: InstructionFile[] = [];
  const seen = new Set<string>();

  const add = (path: string) => {
    if (seen.has(path)) return;
    const file = readInstruction(path);
    if (file) {
      files.push({ ...file, content: applyTemplate(file.content, directory) });
      seen.add(path);
    }
  };

  add(join(appPaths().configDir, "AGENTS.md"));
  for (const dir of ancestors(directory)) {
    add(join(dir, "AGENTS.md"));
  }
  for (const dir of ancestors(directory)) {
    add(join(dir, ".ferro", "AGENTS.md"));
    add(join(dir, ".ca", "AGENTS.md"));
  }
  for (const pattern of config.instructions ?? []) {
    if (!pattern.trim()) continue;
    const absolute = pattern.startsWith("/") || pattern.startsWith("~")
      ? pattern.replace(/^~/, process.env.HOME ?? "")
      : join(directory, pattern);
    if (existsSync(absolute) && !absolute.includes("*")) {
      add(absolute);
      continue;
    }
    const starIndex = absolute.indexOf("*");
    const base = starIndex > 0 ? absolute.slice(0, starIndex).replace(/\/[^/]*$/, "") : directory;
    const namePart = basename(absolute);
    try {
      if (!existsSync(base)) continue;
      for (const entry of readdirSync(base)) {
        if (namePart.includes("*") ? globNameToRegExp(namePart).test(entry) : entry === namePart) {
          add(join(base, entry));
        }
      }
    } catch {
      log.warn("cannot expand instruction glob", { pattern });
    }
  }
  return files;
}

export function instructionsPrompt(files: InstructionFile[], directory: string): string {
  if (!files.length) return "";
  const sections = files.map((file) => {
    const display = file.path.startsWith(directory) ? file.path.slice(directory.length + 1) : file.path;
    return `### ${display}\n\n${file.content.trim()}`;
  });
  return `# Project instructions (AGENTS.md)\n\nThese files are binding project rules. Follow them unless the user explicitly overrides them.\n\n${sections.join("\n\n")}`;
}

export interface ProjectContext {
  git: string;
  instructions: InstructionFile[];
}

export async function projectContext(config: Config, directory: string): Promise<ProjectContext> {
  const instructions = loadInstructions(config, directory);
  let gitText = "Not a git repository.";
  try {
    const info = await getGitInfo(directory);
    if (info.isRepo) {
      const parts = [`Repository root: ${info.root}`, `Branch: ${info.branch ?? "(detached)"}`];
      if (info.changedFiles?.length) {
        parts.push(`Changed files (${info.changedFiles.length}):`);
        parts.push(info.changedFiles.slice(0, 30).map((file) => `  ${file}`).join("\n"));
        if (info.changedFiles.length > 30) parts.push(`  …and ${info.changedFiles.length - 30} more`);
      } else {
        parts.push("Working tree: clean");
      }
      if (info.recentCommits?.length) parts.push(`Recent commits:\n${info.recentCommits.map((line) => `  ${line}`).join("\n")}`);
      gitText = parts.join("\n");
    }
  } catch {
    // git is optional
  }
  return { git: gitText, instructions };
}

export interface FileLineRange {
  startLine: number;
  endLine?: number;
}

export interface FileMention {
  token: string;
  path: string;
  lineRange?: FileLineRange;
}

/** Parse OpenCode-compatible selectors such as src/app.ts#20 or src/app.ts#20-45. */
export function parseFileLineRange(input: string): { base: string; lineRange?: FileLineRange } {
  const hash = input.lastIndexOf("#");
  if (hash <= 0) return { base: input };
  const match = input.slice(hash + 1).match(/^(\d+)(?:-(\d*))?$/);
  if (!match) return { base: input };

  const startLine = Number(match[1]);
  if (!Number.isSafeInteger(startLine) || startLine < 1) return { base: input };
  const requestedEnd = match[2] ? Number(match[2]) : undefined;
  const endLine = requestedEnd && Number.isSafeInteger(requestedEnd) && startLine < requestedEnd
    ? requestedEnd
    : undefined;
  return { base: input.slice(0, hash), lineRange: { startLine, endLine } };
}

/** Select source lines and number them so the model can cite their original positions. */
export function selectFileLines(
  content: string,
  lineRange?: FileLineRange,
): { content: string; lineRange?: FileLineRange & { totalLines: number }; error?: string } {
  if (!lineRange) return { content };

  const lines = content.split(/\r\n|\n|\r/);
  const totalLines = lines.length;
  if (lineRange.startLine > totalLines) {
    return { content: "", error: "Requested line " + lineRange.startLine + " is beyond end of file (" + totalLines + " lines)." };
  }

  const startLine = lineRange.startLine;
  const endLine = Math.min(lineRange.endLine ?? startLine, totalLines);
  const selected = lines
    .slice(startLine - 1, endLine)
    .map((line, index) => String(startLine + index) + ": " + line)
    .join("\n");
  const heading = lineRange.endLine === undefined
    ? "Lines " + startLine + "-" + endLine + " of " + totalLines
    : "Lines " + startLine + "-" + endLine + " of " + totalLines + " (requested)";
  return {
    content: "// " + heading + "\n" + selected,
    lineRange: { startLine, endLine, totalLines },
  };
}

function stripTrailingMentionPunctuation(token: string): string {
  let end = token.length;
  while (end > 0) {
    const code = token.charCodeAt(end - 1);
    if (
      code !== 0x2e && code !== 0x2c && code !== 0x3a &&
      code !== 0x3b && code !== 0x21 && code !== 0x3f
    ) {
      break;
    }
    end -= 1;
  }
  return token.slice(0, end);
}

/** Extract @path mentions that exist on disk, including optional #line or #start-end suffixes. */
export function extractFileMentions(text: string, directory: string): FileMention[] {
  const results: FileMention[] = [];
  const seen = new Set<string>();
  const regex = /(^|[\s(])@([^\s()"'\x60,;]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const token = stripTrailingMentionPunctuation(match[2]!);
    if (!token || token.includes("://")) continue;
    const parsed = parseFileLineRange(token);
    if (!parsed.base) continue;
    const absolute = parsed.base.startsWith("/") ? parsed.base : join(directory, parsed.base);
    if (!existsSync(absolute)) continue;
    const key = absolute + "#" + (parsed.lineRange?.startLine ?? "") + "-" + (parsed.lineRange?.endLine ?? "");
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      token,
      path: absolute,
      ...(parsed.lineRange ? { lineRange: parsed.lineRange } : {}),
    });
  }
  return results;
}
export function agentFilesFor(directory: string): string[] {
  const dirs = [appPaths().agentsDir, join(directory, ".ferro", "agents"), join(directory, ".ca", "agents")];
  const files: string[] = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (entry.endsWith(".md")) files.push(join(dir, entry));
    }
  }
  return files;
}

export function agentConfigFromFile(path: string): { name: string; config: AgentConfig; prompt: string } | undefined {
  try {
    const text = readFileSync(path, "utf8");
    const { frontmatter, body } = parseFrontmatter(text);
    const config: AgentConfig = {};
    if (frontmatter.description) config.description = frontmatter.description;
    if (frontmatter.mode === "primary" || frontmatter.mode === "subagent" || frontmatter.mode === "all") {
      config.mode = frontmatter.mode;
    }
    if (frontmatter.model) config.model = frontmatter.model;
    if (frontmatter.temperature) config.temperature = Number(frontmatter.temperature);
    if (frontmatter.tools) {
      const tools: Record<string, boolean> = {};
      for (const item of frontmatter.tools.split(",")) {
        const name = item.trim();
        if (!name) continue;
        if (name.startsWith("!")) tools[name.slice(1).trim()] = false;
        else tools[name] = true;
      }
      config.tools = tools;
    }
    if (frontmatter.disable === "true") config.disable = true;
    const name = frontmatter.name || basename(path, ".md");
    return { name, config, prompt: body.trim() };
  } catch (error) {
    log.warn("cannot load agent file", { path, error: String(error) });
    return undefined;
  }
}

export function parseFrontmatter(text: string): { frontmatter: Record<string, string>; body: string } {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return { frontmatter: {}, body: normalized };
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) return { frontmatter: {}, body: normalized };
  const head = normalized.slice(4, end);
  const body = normalized.slice(end + 4).replace(/^\n/, "");
  const frontmatter: Record<string, string> = {};
  for (const line of head.split("\n")) {
    const index = line.indexOf(":");
    if (index === -1) continue;
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    if (key) frontmatter[key] = value;
  }
  return { frontmatter, body };
}
