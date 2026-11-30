#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, "..", "dist", "index.js");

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
