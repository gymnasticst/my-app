/** Remove terminal paste line breaks without altering valid API-key characters. */
export function sanitizePastedSecret(value: string): string {
  return value.replace(/[\\r\\n]/g, "");
}

/**
 * OpenTUI exposes printable input in sequence on some terminals and in name
 * on others. Resolve both forms while excluding modified keyboard shortcuts.
 */
export function printableKeyCharacter(key: {
  sequence?: string;
  name: string;
  ctrl?: boolean;
  meta?: boolean;
  super?: boolean;
  hyper?: boolean;
  option?: boolean;
}): string {
  if (key.ctrl || key.meta || key.super || key.hyper || key.option) return "";
  if (key.sequence && key.sequence.length === 1 && key.sequence >= " ") return key.sequence;
  if (key.name === "space") return " ";
  if (key.name.length === 1 && key.name >= " ") return key.name;
  return "";
}
