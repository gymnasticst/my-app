/** Match OpenCode's prompt growth: content-sized, capped at one third of terminal height. */
export function getPromptComposerHeight(value: string, terminalHeight: number): number {
  const maxHeight = Math.max(4, Math.floor(Math.max(0, terminalHeight) / 3));
  const contentHeight = value.split(/\r?\n/).length + 3;
  return Math.max(4, Math.min(maxHeight, contentHeight));
}
