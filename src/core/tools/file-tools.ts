import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import { applyPatch, createTwoFilesPatch } from "diff";
import { defineTool, type Tool, type ToolContext, type ToolResult } from "./types.js";
import { ToolError } from "./tool-error.js";
import { isBinary, isWithinDirectory, relativeTo, resolveInDirectory, walkFiles, globToRegex } from "./path-utils.js";
import { runCommand, which } from "../../util/process.js";
import { truncateMiddle } from "../../util/text.js";
import { writeFileAtomic } from "../../util/atomic.js";
import { AbortedError } from "../../util/errors.js";

const MAX_OUTPUT = 60_000;

function formatLines(text: string, startLine: number): string {
  const lines = text.split("\n");
  const width = String(startLine + lines.length).length;
  return lines.map((line, index) => `${String(startLine + index).padStart(width, "0")}| ${line}`).join("\n");
}

async function ensureWritable(context: ToolContext, absolute: string, relativePath: string, details?: string): Promise<string | null> {
  const outside = !isWithinDirectory(context.directory, absolute);
  if (outside) {
    const result = await context.permissions.ensure({
      sessionId: context.sessionId,
      action: "external_directory",
      resource: absolute,
      title: `Write outside the project: ${absolute}`,
    });
    if (!result.allowed) return `Permission denied: writing outside ${context.directory} is not allowed.`;
  }
  const result = await context.permissions.ensure({
    sessionId: context.sessionId,
    action: "edit",
    resource: relativePath,
    title: `Edit ${relativePath}`,
    details,
  });
  if (!result.allowed) return `Permission denied: editing ${relativePath} is not allowed by the current permission policy.`;
  return null;
}

function backup(context: ToolContext, absolute: string): void {
  if (context.snapshot && context.snapshots) {
    context.snapshots.backup(context.snapshot, absolute);
  }
}

async function ensureReadable(
  context: ToolContext,
  absolute: string,
  action: "read" | "glob" | "grep",
  resource: string,
): Promise<string | null> {
  const outside = !isWithinDirectory(context.directory, absolute);
  if (outside) {
    const external = await context.permissions.ensure({
      sessionId: context.sessionId,
      action: "external_directory",
      resource: absolute,
      title: `Access outside the project: ${absolute}`,
    });
    if (!external.allowed) {
      return `Permission denied: accessing outside ${context.directory} is not allowed.`;
    }
  }

  const result = await context.permissions.ensure({
    sessionId: context.sessionId,
    action,
    resource: outside && action === "read" ? absolute : resource,
    title: action === "read" ? `Read ${resource}` : `${action} ${resource}`,
  });
  return result.allowed ? null : `Permission denied: ${action} ${resource} is not allowed by the current permission policy.`;
}

export const readTool: Tool = defineTool({
  name: "read",
  description:
    "Read a text file from the project. Returns numbered lines. Use offset and limit for large files. Always read a file before editing it.",
  schema: z.object({
    filePath: z.string().min(1).describe("Path to the file, relative to the project directory or absolute"),
    offset: z.number().int().min(1).optional().describe("First line to return (1-based)"),
    limit: z.number().int().min(1).max(5000).optional().describe("Maximum number of lines to return (default 2000)"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const absolute = resolveInDirectory(context.directory, input.filePath);
    const rel = relativeTo(context.directory, absolute);
    const denied = await ensureReadable(context, absolute, "read", isWithinDirectory(context.directory, absolute) ? rel : absolute);
    if (denied) return { title: rel, output: denied, isError: true, denied: true };
    if (!existsSync(absolute)) throw new ToolError(`File not found: ${rel}`);
    if (statSync(absolute).isDirectory()) throw new ToolError(`${rel} is a directory. Use the list tool.`);
    const buffer = readFileSync(absolute);
    if (isBinary(buffer)) throw new ToolError(`${rel} looks like a binary file and cannot be read as text.`);
    const text = buffer.toString("utf8");
    const allLines = text.split("\n");
    const offset = input.offset ?? 1;
    const limit = input.limit ?? 2000;
    if (offset > allLines.length) {
      return { title: rel, output: `File has ${allLines.length} lines; offset ${offset} is past the end.` };
    }
    const selected = allLines.slice(offset - 1, offset - 1 + limit).join("\n");
    const lastLine = Math.min(offset - 1 + limit, allLines.length);
    let output = formatLines(selected, offset);
    if (lastLine < allLines.length) {
      output += `\n\n(Showing lines ${offset}-${lastLine} of ${allLines.length}. Use offset=${lastLine + 1} to continue.)`;
    }
    return { title: `${rel} (${allLines.length} lines)`, output: truncateMiddle(output, MAX_OUTPUT), metadata: { path: rel, lines: allLines.length } };
  },
});

export const writeTool: Tool = defineTool({
  name: "write",
  description:
    "Create or overwrite a file with the given content. Parent directories are created automatically. Prefer edit for small changes to existing files.",
  schema: z.object({
    filePath: z.string().min(1).describe("Path of the file to write"),
    content: z.string().describe("Full file content"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const absolute = resolveInDirectory(context.directory, input.filePath);
    const rel = relativeTo(context.directory, absolute);
    if (existsSync(absolute) && statSync(absolute).isDirectory()) {
      throw new ToolError(`${rel} is a directory.`);
    }
    const denied = await ensureWritable(context, absolute, rel, `write ${rel} (${Buffer.byteLength(input.content)} bytes)`);
    if (denied) return { title: rel, output: denied, isError: true, denied: true };
    backup(context, absolute);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileAtomic(absolute, input.content, 0o644);
    const lines = input.content.split("\n").length;
    context.logger.info("file written", { path: rel, bytes: Buffer.byteLength(input.content) });
    return {
      title: `write ${rel}`,
      output: `Wrote ${Buffer.byteLength(input.content)} bytes (${lines} lines) to ${rel}.`,
      metadata: { path: rel, bytes: Buffer.byteLength(input.content), lines },
    };
  },
});

export const editTool: Tool = defineTool({
  name: "edit",
  description:
    "Replace an exact string in an existing file. oldString must match exactly once unless replaceAll is true. Whitespace and indentation must match. Read the file first.",
  schema: z.object({
    filePath: z.string().min(1).describe("Path of the file to edit"),
    oldString: z.string().describe("Exact text to replace"),
    newString: z.string().describe("Replacement text"),
    replaceAll: z.boolean().optional().describe("Replace every occurrence (default false)"),
  }),
  async execute(input, context): Promise<ToolResult> {
    if (input.oldString === input.newString) throw new ToolError("oldString and newString are identical; nothing to change.");
    const absolute = resolveInDirectory(context.directory, input.filePath);
    const rel = relativeTo(context.directory, absolute);
    const denied = await ensureWritable(context, absolute, rel, `edit ${rel}`);
    if (denied) return { title: rel, output: denied, isError: true, denied: true };
    if (!existsSync(absolute)) throw new ToolError(`File not found: ${rel}. Use write to create it.`);
    if (statSync(absolute).isDirectory()) throw new ToolError(`${rel} is a directory.`);
    const original = readFileSync(absolute, "utf8");
    const occurrences = countOccurrences(original, input.oldString);
    if (occurrences === 0) {
      throw new ToolError(
        `oldString was not found in ${rel}. Read the file again and copy the exact text including whitespace.`,
      );
    }
    if (occurrences > 1 && !input.replaceAll) {
      throw new ToolError(
        `oldString appears ${occurrences} times in ${rel}. Include more surrounding context or set replaceAll=true.`,
      );
    }
    const updated = input.replaceAll ? original.split(input.oldString).join(input.newString) : original.replace(input.oldString, input.newString);
    backup(context, absolute);
    writeFileAtomic(absolute, updated, 0o644);
    const diff = createTwoFilesPatch(rel, rel, original, updated, "before", "after", { context: 3 });
    const added = diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).length;
    const removed = diff.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).length;
    context.logger.info("file edited", { path: rel, added, removed });
    return {
      title: `edit ${rel} (+${added} -${removed})`,
      output: `Edited ${rel}: +${added} -${removed} lines.\n\n${truncateMiddle(diff, 20_000)}`,
      metadata: { path: rel, added, removed, diff },
    };
  },
});

export const deleteTool: Tool = defineTool({
  name: "delete",
  description: "Delete one regular file after permission approval. Directories and symbolic links are refused.",
  schema: z.object({
    filePath: z.string().min(1).describe("Path of the file to delete"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const absolute = resolveInDirectory(context.directory, input.filePath);
    const rel = relativeTo(context.directory, absolute);
    const denied = await ensureWritable(context, absolute, rel, "delete " + rel);
    if (denied) return { title: rel, output: denied, isError: true, denied: true };
    if (!existsSync(absolute)) throw new ToolError("File not found: " + rel);
    const requested = resolve(context.directory, input.filePath);
    if (lstatSync(requested).isSymbolicLink()) {
      throw new ToolError("Refusing to delete symbolic link " + rel + "; target the intended file explicitly.");
    }
    if (!statSync(absolute).isFile()) throw new ToolError("Refusing to delete non-file path " + rel + ".");
    backup(context, absolute);
    unlinkSync(absolute);
    context.logger.info("file deleted", { path: rel });
    return { title: "delete " + rel, output: "Deleted " + rel + ".", metadata: { path: rel, deleted: true } };
  },
});

export const moveTool: Tool = defineTool({
  name: "move",
  description: "Move or rename one regular file after permission approval. Destination must not already exist.",
  schema: z.object({
    from: z.string().min(1).describe("Current file path"),
    to: z.string().min(1).describe("Destination path"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const source = resolveInDirectory(context.directory, input.from);
    const destination = resolveInDirectory(context.directory, input.to);
    const sourceRel = relativeTo(context.directory, source);
    const destinationRel = relativeTo(context.directory, destination);
    if (source === destination) throw new ToolError("Source and destination are the same path.");
    const sourceDenied = await ensureWritable(context, source, sourceRel, "move " + sourceRel + " to " + destinationRel);
    if (sourceDenied) return { title: sourceRel, output: sourceDenied, isError: true, denied: true };
    const destinationDenied = await ensureWritable(context, destination, destinationRel, "move " + sourceRel + " to " + destinationRel);
    if (destinationDenied) return { title: sourceRel, output: destinationDenied, isError: true, denied: true };
    if (!existsSync(source)) throw new ToolError("Source file not found: " + sourceRel);
    const requestedSource = resolve(context.directory, input.from);
    if (lstatSync(requestedSource).isSymbolicLink()) throw new ToolError("Refusing to move symbolic link " + sourceRel + ".");
    if (!statSync(source).isFile()) throw new ToolError("Refusing to move non-file path " + sourceRel + ".");
    if (existsSync(destination)) throw new ToolError("Destination already exists: " + destinationRel + ".");
    backup(context, source);
    backup(context, destination);
    mkdirSync(dirname(destination), { recursive: true });
    try {
      renameSync(source, destination);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      throw new ToolError(
        code === "EXDEV"
          ? "Move crosses filesystem boundaries. Copy the file explicitly, verify it, then delete the source."
          : "Could not move " + sourceRel + " to " + destinationRel + ": " + (error instanceof Error ? error.message : String(error)),
      );
    }
    context.logger.info("file moved", { from: sourceRel, to: destinationRel });
    return { title: "move " + sourceRel, output: "Moved " + sourceRel + " to " + destinationRel + ".", metadata: { from: sourceRel, to: destinationRel } };
  },
});

export const patchTool: Tool = defineTool({
  name: "patch",
  description: "Apply a unified diff to one existing text file. The patch must apply cleanly; the original content is checkpointed first.",
  schema: z.object({
    filePath: z.string().min(1).describe("File path to patch"),
    patch: z.string().min(1).describe("Unified diff for this file"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const absolute = resolveInDirectory(context.directory, input.filePath);
    const rel = relativeTo(context.directory, absolute);
    const denied = await ensureWritable(context, absolute, rel, "apply patch to " + rel);
    if (denied) return { title: rel, output: denied, isError: true, denied: true };
    if (!existsSync(absolute)) throw new ToolError("File not found: " + rel);
    if (!statSync(absolute).isFile()) throw new ToolError("Refusing to patch non-file path " + rel + ".");
    const buffer = readFileSync(absolute);
    if (isBinary(buffer)) throw new ToolError("Refusing to patch binary file " + rel + ".");
    const original = buffer.toString("utf8");
    const updated = applyPatch(original, input.patch);
    if (updated === false) {
      throw new ToolError("Patch did not apply cleanly to " + rel + ". Read the current file and regenerate the diff.");
    }
    if (updated === original) return { title: rel, output: "Patch made no changes to " + rel + "." };
    backup(context, absolute);
    writeFileAtomic(absolute, updated, statSync(absolute).mode & 0o777);
    const diff = createTwoFilesPatch(rel, rel, original, updated, "before", "after", { context: 3 });
    const added = diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).length;
    const removed = diff.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).length;
    context.logger.info("file patched", { path: rel, added, removed });
    return {
      title: "patch " + rel + " (+" + added + " -" + removed + ")",
      output: "Patched " + rel + ": +" + added + " -" + removed + " lines.\n\n" + truncateMiddle(diff, 20_000),
      metadata: { path: rel, added, removed, diff },
    };
  },
});

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = 0;
  while ((index = haystack.indexOf(needle, index)) !== -1) {
    count++;
    index += needle.length;
  }
  return count;
}

export const listTool: Tool = defineTool({
  name: "list",
  description: "List files and directories under a path (project root by default).",
  schema: z.object({
    path: z.string().optional().describe("Directory to list, relative to the project"),
    depth: z.number().int().min(1).max(6).optional().describe("Recursion depth (default 2)"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const root = resolveInDirectory(context.directory, input.path ?? ".");
    const denied = await ensureReadable(context, root, "read", relativeTo(context.directory, root) || ".");
    if (denied) return { title: input.path ?? ".", output: denied, isError: true, denied: true };
    if (!existsSync(root)) throw new ToolError(`Directory not found: ${input.path ?? "."}`);
    if (!statSync(root).isDirectory()) throw new ToolError(`${input.path ?? "."} is a file, not a directory.`);
    const depth = input.depth ?? 2;
    const lines: string[] = [];
    const walk = (dir: string, prefix: string, level: number) => {
      if (level > depth || lines.length > 500) return;
      const entries = readdirSync(dir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (["node_modules", ".git", "dist", ".ferro", "__pycache__", ".venv"].includes(entry.name)) continue;
        const full = join(dir, entry.name);
        const rel = relative(context.directory, full).split("\\").join("/");
        if (entry.isDirectory()) {
          lines.push(`${rel}/`);
          walk(full, prefix, level + 1);
        } else {
          lines.push(rel);
        }
        if (lines.length > 500) return;
      }
    };
    walk(root, "", 1);
    const shown = lines.slice(0, 500);
    return {
      title: `${relativeTo(context.directory, root) || "."} (${shown.length}${lines.length > 500 ? "+" : ""} entries)`,
      output: shown.join("\n") || "(empty directory)",
    };
  },
});

export const globTool: Tool = defineTool({
  name: "glob",
  description: "Find files by glob pattern, e.g. **/*.ts or src/**/*.tsx. Returns matching paths relative to the project.",
  schema: z.object({
    pattern: z.string().min(1).describe("Glob pattern"),
    path: z.string().optional().describe("Directory to search in (default project root)"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const root = resolveInDirectory(context.directory, input.path ?? ".");
    const denied = await ensureReadable(context, root, "glob", input.pattern);
    if (denied) return { title: `glob ${input.pattern}`, output: denied, isError: true, denied: true };
    if (!existsSync(root)) throw new ToolError(`Directory not found: ${input.path ?? "."}`);
    const files = walkFiles(root, { maxFiles: 5000, signal: context.signal });
    const regex = globToRegex(input.pattern);
    const nameOnly = globToRegex(basename(input.pattern));
    const matches = files
      .filter((file) => regex.test(file.relative) || (!input.pattern.includes("/") && nameOnly.test(basename(file.path))))
      .slice(0, 500)
      .map((file) => relative(context.directory, file.path).split("\\").join("/"));
    if (!matches.length) return { title: `glob ${input.pattern}`, output: "No files matched." };
    return {
      title: `glob ${input.pattern} (${matches.length}${files.length > 5000 ? "+" : ""})`,
      output: matches.join("\n"),
      metadata: { count: matches.length },
    };
  },
});

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export const grepTool: Tool = defineTool({
  name: "grep",
  description:
    "Search file contents with a regular expression. Uses ripgrep when available. Returns path:line: text matches.",
  schema: z.object({
    pattern: z.string().min(1).describe("Regular expression to search for"),
    path: z.string().optional().describe("Directory or file to search (default project root)"),
    include: z.string().optional().describe("Glob filter for file names, e.g. *.ts"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const target = resolveInDirectory(context.directory, input.path ?? ".");
    const denied = await ensureReadable(context, target, "grep", input.pattern);
    if (denied) return { title: `grep ${input.pattern}`, output: denied, isError: true, denied: true };
    if (!existsSync(target)) throw new ToolError(`Path not found: ${input.path ?? "."}`);
    const rg = await which("rg");
    if (rg) {
      const parts = [
        shellQuote(rg),
        "--line-number",
        "--no-heading",
        "--color",
        "never",
        "--max-columns",
        "400",
        "--max-count",
        "20",
        "--glob",
        shellQuote("!node_modules"),
        "--glob",
        shellQuote("!.git"),
      ];
      if (input.include) parts.push("--glob", shellQuote(input.include));
      parts.push("-e", shellQuote(input.pattern), shellQuote(target));
      const result = await runCommand({
        command: parts.join(" "),
        cwd: context.directory,
        timeoutMs: 20_000,
        signal: context.signal,
        maxBytes: 512 * 1024,
      });
      if (result.aborted) throw new AbortedError();
      if (result.exitCode === 0) {
        const lines = result.stdout.split(/\r?\n/).filter(Boolean).slice(0, 200);
        const relativeLines = lines.map((line) => {
          const prefix = target.endsWith("/") ? target : target;
          if (line.startsWith(prefix)) {
            const rel = relative(context.directory, line.slice(0, line.indexOf(":") > 0 ? line.indexOf(":") : line.length));
            return rel + line.slice(line.indexOf(":") > 0 ? line.indexOf(":") : line.length);
          }
          return line;
        });
        return {
          title: `grep ${input.pattern} (${relativeLines.length}${lines.length === 200 ? "+" : ""})`,
          output: truncateMiddle(relativeLines.join("\n"), MAX_OUTPUT),
        };
      }
      if (result.exitCode === 1) return { title: `grep ${input.pattern}`, output: "No matches." };
      // fall through to JS search on ripgrep failure
    }

    let regex: RegExp;
    try {
      regex = new RegExp(input.pattern);
    } catch (error) {
      throw new ToolError(`Invalid regular expression: ${error instanceof Error ? error.message : String(error)}`);
    }
    const files = statSync(target).isFile()
      ? [{ path: target, relative: relative(context.directory, target) }]
      : walkFiles(target, { maxFiles: 3000, signal: context.signal });
    const includeRegex = input.include ? globToRegex(input.include) : undefined;
    const matches: string[] = [];
    for (const file of files) {
      if (matches.length >= 200) break;
      if (includeRegex && !includeRegex.test(basename(file.path))) continue;
      let content: string;
      try {
        const buffer = readFileSync(file.path);
        if (isBinary(buffer)) continue;
        content = buffer.toString("utf8");
      } catch {
        continue;
      }
      const lines = content.split("\n");
      for (let i = 0; i < lines.length && matches.length < 200; i++) {
        if (regex.test(lines[i]!)) {
          matches.push(`${relative(context.directory, file.path)}:${i + 1}: ${lines[i]!.slice(0, 400)}`);
        }
      }
    }
    return {
      title: `grep ${input.pattern} (${matches.length})`,
      output: matches.length ? truncateMiddle(matches.join("\n"), MAX_OUTPUT) : "No matches.",
    };
  },
});

export const fileTools: Tool[] = [readTool, writeTool, editTool, deleteTool, moveTool, patchTool, listTool, globTool, grepTool];
