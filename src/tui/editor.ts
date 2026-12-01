import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCommandLine } from "./mcp-input.js";

export interface ExternalEditorOptions {
  value: string;
  cwd: string;
  suspend: () => Promise<void> | void;
  resume: () => Promise<void> | void;
}

/** Open the current prompt in VISUAL/EDITOR and return the edited text. */
export async function openExternalEditor(options: ExternalEditorOptions): Promise<string> {
  const configured = process.env.VISUAL?.trim() || process.env.EDITOR?.trim();
  if (!configured) throw new Error("Set $VISUAL or $EDITOR to open an external editor.");

  const command = parseCommandLine(configured);
  const directory = await mkdtemp(join(tmpdir(), "codeagent-editor-"));
  const file = join(directory, "prompt.md");
  await writeFile(file, options.value, "utf8");
  await options.suspend();

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command[0]!, [...command.slice(1), file], {
        cwd: options.cwd,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`Editor exited with ${signal ? `signal ${signal}` : `code ${code}`}.`));
      });
    });
    return await readFile(file, "utf8");
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    await options.resume();
  }
}
