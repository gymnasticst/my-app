import { createInterface } from "node:readline";
import { CodeAgentError } from "../util/errors.js";

export async function askLine(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await new Promise<string>((resolve) => {
      rl.question(question, (answer) => resolve(answer.trim()));
    });
  } finally {
    rl.close();
  }
}

export async function confirm(question: string, options: { defaultYes?: boolean } = {}): Promise<boolean> {
  if (!process.stdin.isTTY) {
    throw new CodeAgentError("USAGE", "Confirmation required, but stdin is not a terminal.", {
      hint: "Pass --yes to confirm non-interactively.",
    });
  }
  const suffix = options.defaultYes ? " [Y/n] " : " [y/N] ";
  const answer = (await askLine(`${question}${suffix}`)).toLowerCase();
  if (!answer) return Boolean(options.defaultYes);
  return answer === "y" || answer === "yes" || answer === "д" || answer === "да";
}

export async function promptSecret(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    const value = Buffer.concat(chunks).toString("utf8").trim();
    if (!value) throw new CodeAgentError("USAGE", "No API key received on stdin.");
    return value;
  }
  process.stderr.write(label);
  const stdin = process.stdin;
  stdin.resume();
  stdin.setRawMode?.(true);
  let value = "";
  try {
    return await new Promise<string>((resolve, reject) => {
      const onData = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        for (const char of text) {
          if (char === "\r" || char === "\n") {
            cleanup();
            process.stderr.write("\n");
            resolve(value.trim());
            return;
          }
          if (char === "\u0003") {
            cleanup();
            process.stderr.write("\n");
            reject(new CodeAgentError("ABORTED", "Cancelled"));
            return;
          }
          if (char === "\u007f" || char === "\b") {
            if (value.length) {
              value = value.slice(0, -1);
              process.stderr.write("\b \b");
            }
            continue;
          }
          value += char;
          process.stderr.write("*");
        }
      };
      const cleanup = () => {
        stdin.off("data", onData);
        stdin.setRawMode?.(false);
        stdin.pause();
      };
      stdin.on("data", onData);
    });
  } finally {
    stdin.setRawMode?.(false);
  }
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
