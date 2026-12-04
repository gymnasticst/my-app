#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, "..", "dist", "index.js");

// OpenTUI needs Node's FFI API and Solid's universal runtime condition.
// Re-exec before importing the application graph so both are active consistently.
const needsFfi = !process.execArgv.includes("--experimental-ffi");
const needsSolidCondition =
  !process.execArgv.includes("--conditions=browser") &&
  !process.env.NODE_OPTIONS?.includes("--conditions=browser");
if (!process.versions.bun && (needsFfi || needsSolidCondition)) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 26 || (major === 26 && minor < 4)) {
    console.error("CodeAgent TUI requires Node.js 26.4 or newer.");
    process.exit(1);
  }
  const { spawnSync } = await import("node:child_process");
  const runtimeArgs = [];
  if (needsFfi) runtimeArgs.push("--experimental-ffi");
  if (needsSolidCondition) runtimeArgs.push("--conditions=browser");
  const child = spawnSync(process.execPath, [
    ...runtimeArgs,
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
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`ca: failed to load the application module: ${detail}`);
    console.error("Check that the package includes dist/ and all production dependencies are installed.");
    process.exit(1);
  }
  console.error(`ca: fatal: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
}
