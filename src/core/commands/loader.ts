import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
import { parseFrontmatter } from "../context/instructions.js";
import { appPaths } from "../../util/paths.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("commands");

export type CommandScope = "project" | "global";

export interface CommandDefinition {
  name: string;
  description?: string;
  agent?: string;
  model?: string;
  template: string;
  source: string;
  scope: CommandScope;
}

export interface SkillDefinition {
  name: string;
  description: string;
  body: string;
  source: string;
  scope: CommandScope;
}

export interface LoadOptions {
  globalDir?: string;
  projectDir?: string;
}

export function projectCommandsDir(directory: string): string {
  return join(directory, ".ca", "commands");
}

export function projectSkillsDir(directory: string): string {
  return join(directory, ".ca", "skills");
}

function legacyProjectCommandsDir(directory: string): string {
  return join(directory, ".ferro", "commands");
}

function legacyProjectSkillsDir(directory: string): string {
  return join(directory, ".ferro", "skills");
}

function walkMarkdown(root: string): string[] {
  const files: string[] = [];
  const visit = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && extname(entry.name).toLowerCase() === ".md") {
        files.push(full);
      }
    }
  };
  if (existsSync(root) && statSync(root).isDirectory()) visit(root);
  return files;
}

function commandName(root: string, file: string): string {
  const rel = relative(root, file).replace(/\\/g, "/");
  return rel.slice(0, -extname(rel).length);
}

function splitValue(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : undefined;
}

export function loadCommands(directory: string, options: LoadOptions = {}): CommandDefinition[] {
  const roots: Array<{ root: string; scope: CommandScope }> = [
    { root: options.globalDir ?? appPaths().commandsDir, scope: "global" },
    { root: legacyProjectCommandsDir(directory), scope: "project" },
    { root: options.projectDir ?? projectCommandsDir(directory), scope: "project" },
  ];
  const commands = new Map<string, CommandDefinition>();
  for (const { root, scope } of roots) {
    for (const file of walkMarkdown(root)) {
      try {
        const text = readFileSync(file, "utf8");
        const { frontmatter, body } = parseFrontmatter(text);
        if (frontmatter.enabled === "false") continue;
        const name = commandName(root, file);
        if (!name) continue;
        commands.set(name, {
          name,
          description: splitValue(frontmatter.description),
          agent: splitValue(frontmatter.agent),
          model: splitValue(frontmatter.model),
          template: body.trim(),
          source: file,
          scope,
        });
      } catch (error) {
        log.warn("cannot load command file", { path: file, error: String(error) });
      }
    }
  }
  return [...commands.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function loadSkills(directory: string, options: LoadOptions = {}): SkillDefinition[] {
  const roots: Array<{ root: string; scope: CommandScope }> = [
    { root: options.globalDir ?? appPaths().skillsDir, scope: "global" },
    { root: legacyProjectSkillsDir(directory), scope: "project" },
    { root: options.projectDir ?? projectSkillsDir(directory), scope: "project" },
  ];
  const skills = new Map<string, SkillDefinition>();
  for (const { root, scope } of roots) {
    if (!existsSync(root)) continue;
    let entries;
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(root, entry.name);
      let file: string | undefined;
      if (entry.isDirectory()) {
        const candidate = join(full, "SKILL.md");
        if (existsSync(candidate)) file = candidate;
      } else if (entry.isFile() && extname(entry.name).toLowerCase() === ".md") {
        file = full;
      }
      if (!file) continue;
      try {
        const text = readFileSync(file, "utf8");
        const { frontmatter, body } = parseFrontmatter(text);
        if (frontmatter.enabled === "false") continue;
        const name = splitValue(frontmatter.name) ?? (entry.isDirectory() ? entry.name : basename(entry.name, ".md"));
        if (!name || !body.trim()) continue;
        const description = splitValue(frontmatter.description) ?? firstParagraph(body);
        skills.set(name, { name, description, body: body.trim(), source: file, scope });
      } catch (error) {
        log.warn("cannot load skill file", { path: file, error: String(error) });
      }
    }
  }
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function firstParagraph(body: string): string {
  const paragraph = body.trim().split(/\n\s*\n/)[0] ?? "";
  return paragraph.replace(/\s+/g, " ").trim().slice(0, 200);
}

export function renderCommand(command: CommandDefinition, argumentText: string): string {
  const args = argumentText.trim();
  const words = args.length ? args.split(/\s+/) : [];
  let body = command.template;
  body = body.replace(/\$ARGUMENTS/g, args).replace(/\{\{\s*args\s*\}\}/gi, args);
  body = body.replace(/\$(\d+)/g, (_match, index: string) => words[Number(index) - 1] ?? "");
  if (args && !/\$(ARGUMENTS|\d+)|\{\{\s*args\s*\}\}/i.test(command.template)) {
    body = `${body}\n\n${args}`;
  }
  return body.trim();
}

export function skillsPrompt(skills: SkillDefinition[]): string {
  if (!skills.length) return "";
  const lines = skills.map((skill) => `- ${skill.name}: ${skill.description}`);
  return [
    "## Skills",
    "Specialised instructions available in this project. When a task matches a skill, load it with the `skill` tool before acting, then follow its instructions.",
    ...lines,
  ].join("\n");
}

export function findCommand(commands: CommandDefinition[], name: string): CommandDefinition | undefined {
  return commands.find((command) => command.name === name);
}
