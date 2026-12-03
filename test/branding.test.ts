import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

const root = process.cwd();
const legacyBrand = ["fer", "ro"].join("");
const ignoredDirectories = new Set([".git", "node_modules", "dist", "coverage", ".cache"]);

function findLegacyBrand(directory: string): string[] {
  const matches: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) matches.push(...findLegacyBrand(join(directory, entry.name)));
      continue;
    }
    if (!entry.isFile()) continue;
    const path = relative(root, join(directory, entry.name));
    if (path === "test/branding.test.ts") continue;
    if (readFileSync(join(directory, entry.name), "utf8").toLowerCase().includes(legacyBrand)) {
      matches.push(relative(root, join(directory, entry.name)));
    }
  }
  return matches;
}

test("repository contains no previous product branding", () => {
  assert.deepEqual(findLegacyBrand(root), []);
});
