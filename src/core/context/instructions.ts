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
        if (namePart.includes("*") ? new RegExp(`^${namePart.replace(/\./g, "\\.").replace(/\*/g, ".*")}$`).test(entry) : entry === namePart) {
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

/** Extract @path mentions that exist on disk. */
export function extractFileMentions(text: string, directory: string): { token: string; path: string }[] {
  const results: { token: string; path: string }[] = [];
  const seen = new Set<string>();
  const regex = /(^|[\s(])@([^\s()"'`,;]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    let token = match[2]!;
    token = token.replace(/[.,:;!?]+$/, "");
    if (!token || token.includes("://")) continue;
    const absolute = token.startsWith("/") ? token : join(directory, token);
    if (!existsSync(absolute) || seen.has(absolute)) continue;
    seen.add(absolute);
    results.push({ token, path: absolute });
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
