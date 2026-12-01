export function parseCommandLine(value: string): string[] {
  const args: string[] = [];
  let token = "";
  let quote: "'" | '"' | undefined;
  let escaped = false;
  let started = false;

  for (const char of value) {
    if (escaped) {
      token += char;
      escaped = false;
      started = true;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      started = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = undefined;
      else token += char;
      started = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) {
        args.push(token);
        token = "";
        started = false;
      }
      continue;
    }
    token += char;
    started = true;
  }

  if (escaped) throw new Error("Command ends with an unfinished escape.");
  if (quote) throw new Error("Command contains an unmatched quote.");
  if (started) args.push(token);
  if (!args.length || !args[0]?.trim()) throw new Error("Command cannot be empty.");
  return args;
}

export function validateMcpServerName(value: string): string {
  const name = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) {
    throw new Error("Use 1–64 letters, numbers, dots, underscores or hyphens; the name must start with a letter or number.");
  }
  return name;
}
