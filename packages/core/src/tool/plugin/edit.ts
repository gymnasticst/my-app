/**
 * CodeAgent adaptation of OpenCode packages/core/src/tool/plugin/edit.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Preserves OpenCode exact-match, typographic normalization, trailing-whitespace fallback,
 * replaceAll semantics and mixed LF/CRLF endings. Permission-safe miss hints are deferred
 * until the separate read-permission service is connected.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as EditTool from "./edit.js";

import { randomUUID } from "node:crypto";
import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Buffer } from "node:buffer";
import { Effect, Schema } from "effect";
import * as Tool from "../../../../schema/src/tool.js";
import * as PermissionError from "../../permission/error.js";
import * as SafePath from "../../filesystem/safe-path.js";

export const name = "edit";
const CRLF = "\r\n";
const MAX_EDIT_BYTES = 4 * 1024 * 1024;

export const Input = Schema.Struct({
  path: Schema.String.annotate({ description: "File to edit" }),
  oldString: Schema.String.annotate({ description: "Exact text to find and replace" }),
  newString: Schema.String.annotate({ description: "Text to replace oldString with; must differ from oldString" }),
  replaceAll: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Replace every occurrence. Defaults to false; otherwise oldString must match exactly once.",
  }),
});
export const Output = Schema.String;

interface Match {
  readonly start: number;
  readonly end: number;
}

const locks = new Map<string, Promise<void>>();
const withLock = async <A>(key: string, run: () => Promise<A>): Promise<A> => {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  locks.set(key, current);
  await previous;
  try {
    return await run();
  } finally {
    release();
    if (locks.get(key) === current) locks.delete(key);
  }
};

const normalizeForMatch = (value: string) =>
  value
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");

const findOccurrences = (content: string, search: string): Match[] => {
  const result: Match[] = [];
  let offset = 0;
  while ((offset = content.indexOf(search, offset)) !== -1) {
    result.push({ start: offset, end: offset + search.length });
    offset += search.length;
  }
  return result;
};

const findLineOccurrences = (content: string, search: string): Match[] => {
  const trailingNewline = search.endsWith("\n");
  const expected = search.split("\n");
  if (trailingNewline) expected.pop();
  const lines = [...content.matchAll(/[^\n]*(?:\n|$)/g)]
    .filter((match) => match[0] !== "")
    .map((match) => {
      const newline = match[0].endsWith("\n");
      const text = newline ? match[0].slice(0, -1) : match[0];
      return {
        start: match.index!,
        end: match.index! + match[0].length,
        text,
        contentEnd: match.index! + text.length - (text.endsWith("\r") ? 1 : 0),
        newline,
      };
    });
  const candidates = lines.flatMap((line, index) => {
    const actual = lines.slice(index, index + expected.length);
    if (actual.length !== expected.length) return [];
    if (!actual.every((item, lineIndex) =>
      normalizeForMatch(item.text.trimEnd()) === normalizeForMatch(expected[lineIndex]!.trimEnd()),
    )) return [];
    const last = actual.at(-1)!;
    if (trailingNewline && !last.newline) return [];
    return [{ start: line.start, end: trailingNewline ? last.end : last.contentEnd }];
  });
  return candidates.reduce<Match[]>((result, candidate) => {
    if (result.some((match) => match.end > candidate.start && match.start < candidate.end)) return result;
    result.push(candidate);
    return result;
  }, []);
};

const lineEnding = (text: string, fallback: string) => {
  const crlfCount = text.split(CRLF).length - 1;
  const lfCount = text.split("\n").length - 1 - crlfCount;
  if (crlfCount === lfCount) return fallback;
  return crlfCount > lfCount ? CRLF : "\n";
};

const alignLines = (before: string[], after: string[]) => {
  const width = after.length + 1;
  const table = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--)
      table[i * width + j] =
        before[i] === after[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  const result: (number | undefined)[] = [];
  const gap = { before: [] as number[], after: [] as number[] };
  const flush = () => {
    gap.after.forEach((j, k) => { result[j] = gap.before[k]; });
    gap.before = [];
    gap.after = [];
  };
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      flush();
      result[j++] = i++;
      continue;
    }
    if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) gap.before.push(i++);
    else gap.after.push(j++);
  }
  while (i < before.length) gap.before.push(i++);
  while (j < after.length) gap.after.push(j++);
  flush();
  return result;
};

const withRegionEndings = (region: string, replacement: string, fallback: string) => {
  const before = region.split(/\r?\n/);
  const endings = [...region.matchAll(/\r?\n/g)].map((match) => match[0]);
  const after = replacement.split("\n");
  const key = (line: string) => normalizeForMatch(line.trimEnd());
  const source = alignLines(before.map(key), after.map(key));
  return after
    .map((line, index) => (index === after.length - 1 ? line : line + (endings[source[index]!] ?? fallback)))
    .join("");
};

const countBefore = (positions: number[], offset: number) => {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (positions[middle]! < offset) low = middle + 1;
    else high = middle;
  }
  return low;
};

const matchView = (source: string, oldString: string, newString: string) => {
  const view = source.replaceAll(CRLF, "\n");
  const removed = [...source.matchAll(/\r\n/g)].map((match, index) => match.index! - index);
  const fileEnding = lineEnding(source, "\n");
  const search = oldString.replaceAll(CRLF, "\n");
  const replacement = newString.replaceAll(CRLF, "\n");
  const exact = findOccurrences(view, search);
  const unicode = exact.length > 0 ? [] : findOccurrences(normalizeForMatch(view), normalizeForMatch(search));
  const trailing = exact.length > 0 || unicode.length > 0 ? [] : findLineOccurrences(view, search);
  return {
    matches: (exact.length > 0 ? exact : unicode.length > 0 ? unicode : trailing).map((match) => ({
      start: match.start + countBefore(removed, match.start),
      end: match.end + countBefore(removed, match.end),
    })),
    replace: (match: Match) => {
      const region = source.slice(match.start, match.end);
      return withRegionEndings(region, replacement, lineEnding(region, fileEnding));
    },
  };
};

const blocked = (permission: string, resource: string, reason: string) =>
  new Tool.Error({
    message: reason,
    error: new PermissionError.BlockedError({
      rules: [{ action: permission, resource, effect: "deny" }],
      permission,
      resources: [resource],
      reason,
    }),
  });

const mapError = (cause: unknown, path: string) => {
  if (cause instanceof Tool.Error) return cause;
  if (cause instanceof SafePath.OutsideWorkspaceError)
    return blocked("external_directory", cause.resource, cause.message);
  if (cause instanceof SafePath.SymlinkWriteError)
    return blocked("edit", cause.resource, cause.message);
  if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
    return new Tool.Error({ message: `File not found: ${path}` });
  return new Tool.Error({
    message: cause instanceof Error ? `Unable to edit ${path}: ${cause.message}` : `Unable to edit ${path}: ${String(cause)}`,
  });
};

const apply = async (directory: string, input: typeof Input.Type) => {
  if (input.oldString === input.newString)
    throw new Tool.Error({ message: "No changes to apply: oldString and newString are identical." });
  if (input.oldString === "")
    throw new Tool.Error({ message: "oldString must not be empty. Use write to create or overwrite a file." });

  const initial = await SafePath.resolveWritePath(directory, input.path);
  return withLock(initial.absolute, async () => {
    const target = await SafePath.resolveWritePath(directory, input.path);
    const info = await stat(target.absolute);
    if (!info.isFile()) throw new Tool.Error({ message: `Path is a directory, not a file: ${input.path}` });
    if (info.size > MAX_EDIT_BYTES) throw new Tool.Error({ message: `File is too large to edit safely: ${input.path}` });
    const bytes = await readFile(target.absolute);
    if (bytes.includes(0)) throw new Tool.Error({ message: `Unable to edit ${input.path}: binary files are not supported` });
    let source: string;
    try {
      source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Tool.Error({ message: `Unable to edit ${input.path}: file is not valid UTF-8 text` });
    }

    const endingsOnly = input.oldString.replaceAll("\r", "") === input.newString.replaceAll("\r", "");
    const { matches, replace } = endingsOnly
      ? { matches: findOccurrences(source, input.oldString), replace: () => input.newString }
      : matchView(source, input.oldString, input.newString);
    const replacements = matches.length;
    if (replacements === 0)
      throw new Tool.Error({
        message: `Could not find oldString in ${input.path}. It must match exactly, including whitespace and indentation.`,
      });
    if (replacements > 1 && input.replaceAll !== true)
      throw new Tool.Error({
        message: `Found ${replacements} matches for oldString, but expected exactly one. Add more surrounding context to make oldString unique, or set replaceAll to true to replace every occurrence.`,
      });

    const selected = input.replaceAll === true ? matches : matches.slice(0, 1);
    const replaced = [
      ...selected.flatMap((match, index) => [
        source.slice(selected[index - 1]?.end ?? 0, match.start),
        replace(match),
      ]),
      source.slice(selected.at(-1)?.end ?? 0),
    ].join("");
    if (replaced === source)
      throw new Tool.Error({
        message: endingsOnly
          ? `No changes to apply: ${input.path} already has those line endings.`
          : `No changes to apply: the edit leaves ${input.path} unchanged. Line endings follow the file; to change them, write \\r explicitly in oldString or newString.`,
      });

    const temporary = join(dirname(target.absolute), `.${basename(target.absolute)}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, replaced, { encoding: "utf8", mode: info.mode & 0o777, flag: "wx" });
      await rename(temporary, target.absolute);
    } catch (cause) {
      await unlink(temporary).catch(() => undefined);
      throw cause;
    }
    const message = `Edited ${target.relative} (${replacements} replacement${replacements === 1 ? "" : "s"})`;
    return {
      output: message,
      content: message,
      metadata: { files: [{ path: target.relative, before: source, after: replaced }] },
    };
  });
};

export const make = (directory: string): Tool.Info<typeof Input, typeof Output> => ({
  name,
  description: [
    "Edit a file by replacing exact text. oldString must match exactly once unless replaceAll is true.",
    "Matching tolerates typographic quote, dash and space variants, then trailing whitespace per line.",
    "Existing LF/CRLF line endings are preserved; line-number prefixes from read output must not be included.",
  ].join(" "),
  input: Input,
  output: Output,
  options: { permission: "edit", codemode: false },
  execute: (input) =>
    Effect.tryPromise({
      try: () => apply(directory, input),
      catch: (cause) => mapError(cause, input.path),
    }),
});
