import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./cli/main.js";
import { printError } from "./cli/format.js";
import { isCodeAgentError } from "./util/errors.js";

export async function main(argv: string[]): Promise<void> {
  try {
    const code = await runCli(argv);
    process.exitCode = code;
  } catch (error) {
    printError(error);
    process.exitCode = isCodeAgentError(error) ? error.exitCode : 1;
  }
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry && resolve(fileURLToPath(import.meta.url)) === entry) {
  void main(process.argv.slice(2));
}
