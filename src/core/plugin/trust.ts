import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { appPaths } from "../../util/paths.js";

const EXTENSION = /\.(mjs|cjs|js)$/;
const TRUST_FILE = () => join(appPaths().stateDir, "plugin-trust", "trust.json");

export function safePluginText(value: string): string {
  return Array.from(value, (character) => {
    const code = character.codePointAt(0)!;
    return code < 0x20 || (code >= 0x7f && code <= 0x9f)
      ? "\\u" + code.toString(16).padStart(4, "0")
      : character;
  }).join("");
}

export interface ProjectPluginInfo {
  name: string;
  path: string;
  sha256?: string;
  trusted: boolean;
  blockedReason?: string;
}

interface TrustRecord {
  project: string;
  name: string;
  path: string;
  sha256: string;
  trustedAt: number;
}

function isWithin(parent: string, candidate: string): boolean {
  const rel = relative(parent, candidate);
  return rel === "" || (!isAbsolute(rel) && !rel.startsWith(".." + sep) && rel !== "..");
}

function projectRoot(directory: string): string {
  return realpathSync(directory);
}

function readRecords(): TrustRecord[] {
  const path = TRUST_FILE();
  if (!existsSync(path)) return [];
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) return [];
    const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is TrustRecord =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as TrustRecord).project === "string" &&
      typeof (item as TrustRecord).name === "string" &&
      typeof (item as TrustRecord).path === "string" &&
      typeof (item as TrustRecord).sha256 === "string" &&
      typeof (item as TrustRecord).trustedAt === "number",
    );
  } catch {
    return [];
  }
}

function writeRecords(records: TrustRecord[]): void {
  const path = TRUST_FILE();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
  const temporary = path + "." + process.pid + "." + randomUUID() + ".tmp";
  writeFileSync(temporary, JSON.stringify(records, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

export function listProjectPlugins(directory: string): ProjectPluginInfo[] {
  const project = projectRoot(directory);
  const pluginDirectory = join(project, ".ca", "plugins");
  if (!existsSync(pluginDirectory)) return [];

  let canonicalDirectory: string;
  try {
    canonicalDirectory = realpathSync(pluginDirectory);
  } catch {
    return [{ name: ".ca/plugins", path: pluginDirectory, trusted: false, blockedReason: "plugin directory cannot be resolved" }];
  }
  if (!isWithin(project, canonicalDirectory)) {
    return [{ name: ".ca/plugins", path: canonicalDirectory, trusted: false, blockedReason: "plugin directory resolves outside the project" }];
  }

  const records = readRecords();
  const result: ProjectPluginInfo[] = [];
  for (const entry of readdirSync(pluginDirectory)) {
    if (!EXTENSION.test(entry)) continue;
    const name = entry.replace(EXTENSION, "");
    const lexicalPath = join(pluginDirectory, entry);
    try {
      const canonicalPath = realpathSync(lexicalPath);
      if (!isWithin(canonicalDirectory, canonicalPath)) {
        result.push({ name, path: canonicalPath, trusted: false, blockedReason: "plugin symlink resolves outside .ca/plugins" });
        continue;
      }
      if (!EXTENSION.test(canonicalPath) || !statSync(canonicalPath).isFile()) {
        result.push({ name, path: canonicalPath, trusted: false, blockedReason: "plugin target is not a supported regular file" });
        continue;
      }
      const sha256 = createHash("sha256").update(readFileSync(canonicalPath)).digest("hex");
      const trusted = records.some((record) =>
        record.project === project &&
        record.name === name &&
        record.path === canonicalPath &&
        record.sha256 === sha256,
      );
      result.push({ name, path: canonicalPath, sha256, trusted });
    } catch {
      result.push({ name, path: lexicalPath, trusted: false, blockedReason: "plugin path cannot be resolved or read" });
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export function trustProjectPlugin(
  directory: string,
  name: string,
  approval: { path: string; sha256: string },
): ProjectPluginInfo {
  const plugin = listProjectPlugins(directory).find((entry) => entry.name === name);
  if (!plugin) throw new Error("Project plugin not found: " + name);
  if (plugin.blockedReason || !plugin.sha256) {
    throw new Error("Cannot trust project plugin " + name + ": " + (plugin.blockedReason ?? "invalid plugin file"));
  }
  if (plugin.path !== approval.path || plugin.sha256 !== approval.sha256) {
    throw new Error("Project plugin changed after review; inspect the new canonical path and digest before approving it again.");
  }
  const project = projectRoot(directory);
  const records = readRecords().filter((record) => !(record.project === project && record.name === name));
  records.push({ project, name, path: plugin.path, sha256: plugin.sha256, trustedAt: Date.now() });
  writeRecords(records);
  return { ...plugin, trusted: true };
}

export function revokeProjectPlugin(directory: string, name: string): boolean {
  const project = projectRoot(directory);
  const records = readRecords();
  const next = records.filter((record) => !(record.project === project && record.name === name));
  if (next.length === records.length) return false;
  writeRecords(next);
  return true;
}
