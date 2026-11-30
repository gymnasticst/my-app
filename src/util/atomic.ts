import { chmodSync, renameSync, writeFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";

export function writeFileAtomic(path: string, content: string, mode?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, content, { encoding: "utf8", mode: mode ?? 0o600 });
  if (mode !== undefined) {
    try {
      chmodSync(tmp, mode);
    } catch {
      // best effort on platforms without POSIX modes
    }
  }
  renameSync(tmp, path);
}

export function readFileIfExists(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  return readFileSync(path, "utf8");
}
