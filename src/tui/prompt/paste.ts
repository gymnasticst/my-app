export interface PastedTextEntry {
  placeholder: string;
  text: string;
}

/** OpenCode's default paste policy: summarize large or multiline input in the editor. */
export function summarizePastedText(text: string): string | undefined {
  const content = text.trim();
  if (!content) return undefined;
  const lineCount = (content.match(/\n/g)?.length ?? 0) + 1;
  if (lineCount < 3 && content.length <= 150) return undefined;
  return `[Pasted ~${lineCount} lines]`;
}

/** Expand only placeholders still present in the edited prompt, in insertion order. */
export function expandPastedTextPlaceholders(text: string, pasted: readonly PastedTextEntry[]): string {
  let cursor = 0;
  let result = "";
  for (const part of pasted) {
    const index = text.indexOf(part.placeholder, cursor);
    if (index === -1) continue;
    result += text.slice(cursor, index) + part.text;
    cursor = index + part.placeholder.length;
  }
  return result + text.slice(cursor);
}
