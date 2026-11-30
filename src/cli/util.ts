import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { FerroError } from "../util/errors.js";

export function resolveDirectory(input?: string): string {
  const directory = resolve(input ?? process.cwd());
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new FerroError("USAGE", `Directory not found: ${directory}`);
  }
  return directory;
}

export function assertInsideProject(directory: string, path: string): string {
  const absolute = resolve(directory, path);
  if (!absolute.startsWith(resolve(directory))) {
    throw new FerroError("USAGE", `Path escapes the project directory: ${path}`);
  }
  return absolute;
}
