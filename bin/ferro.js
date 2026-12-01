#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, "..", "dist", "index.js");

// OpenTUI's native renderer uses Node's FFI API. Re-exec the CLI with the
// required flag before importing the application module graph.
if (!process.versions.bun && !process.execArgv.includes("--experimental-ffi")) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 26 || (major === 26 && minor < 4)) {
    console.error("Ferro TUI requires Node.js 26.4 or newer.");
    process.exit(1);
  }
  const { spawnSync } = await import("node:child_process");
  const child = spawnSync(process.execPath, [
    "--experimental-ffi",
    fileURLToPath(import.meta.url),
    ...process.argv.slice(2),
  ], { stdio: "inherit", env: process.env });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

try {
  const mod = await import(pathToFileURL(entry).href);
  await mod.main(process.argv.slice(2));
} catch (error) {
  if (error && error.code === "ERR_MODULE_NOT_FOUND") {
    console.error("ferro: dist/ is missing. Run `npm run build` (or reinstall the package).");
    process.exit(1);
  }
  console.error(`ferro: fatal: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
}
