import { existsSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { bool, flag, type Args } from "../args.js";
import { ui } from "../format.js";
import { appPaths } from "../../util/paths.js";
import { BRAND, VERSION } from "../../brand.js";
import { runCommand } from "../../util/process.js";
import { confirm } from "../prompt.js";
import { CodeAgentError } from "../../util/errors.js";

export async function pathsCommand(args: Args): Promise<number> {
  const paths = appPaths();
  if (bool(args, "json")) {
    process.stdout.write(`${JSON.stringify(paths, null, 2)}\n`);
    return 0;
  }
  const rows: Array<[string, string]> = [
    ["config", paths.configDir],
    ["data", paths.dataDir],
    ["database", paths.dbPath],
    ["auth", paths.authPath],
    ["logs", paths.logDir],
    ["snapshots", paths.snapshotDir],
    ["agents", paths.agentsDir],
    ["plugins", paths.pluginsDir],
    ["worktrees", paths.worktreeDir],
    ["settings", paths.statePath],
  ];
  process.stdout.write(`${rows.map(([label, value]) => `${label.padEnd(10)} ${value}`).join("\n")}\n`);
  return 0;
}

function localInstallRoot(): string | undefined {
  const value = process.env.CODEAGENT_INSTALL_ROOT?.trim();
  return value || undefined;
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

const VERSION_PATTERN =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function isValidVersion(value: string): boolean {
  return VERSION_PATTERN.test(value);
}

export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const match = VERSION_PATTERN.exec(value);
    if (!match) throw new Error(`Invalid semantic version: ${value}`);
    return {
      core: [BigInt(match[1]!), BigInt(match[2]!), BigInt(match[3]!)],
      pre: match[4]?.split("."),
    };
  };
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < 3; index++) {
    const one = left.core[index] ?? 0n;
    const two = right.core[index] ?? 0n;
    if (one !== two) return one < two ? -1 : 1;
  }
  if (!left.pre && !right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;

  const length = Math.max(left.pre.length, right.pre.length);
  for (let index = 0; index < length; index++) {
    const one = left.pre[index];
    const two = right.pre[index];
    if (one === undefined) return -1;
    if (two === undefined) return 1;
    if (one === two) continue;
    const oneNumeric = /^\d+$/.test(one);
    const twoNumeric = /^\d+$/.test(two);
    if (oneNumeric && twoNumeric) {
      const numericOne = BigInt(one);
      const numericTwo = BigInt(two);
      return numericOne < numericTwo ? -1 : 1;
    }
    if (oneNumeric !== twoNumeric) return oneNumeric ? -1 : 1;
    return one < two ? -1 : 1;
  }
  return 0;
}

export async function upgradeCommand(args: Args): Promise<number> {
  const dryRun = bool(args, "dry-run");
  const installRoot = localInstallRoot();

  if (installRoot) {
    const command = "curl -fsSL https://raw.githubusercontent.com/gymnasticst/my-app/main/install.sh | bash";
    if (dryRun) {
      process.stdout.write(`${ui.muted("Would update CodeAgent from the public main branch into:")} ${installRoot}\n`);
      process.stdout.write(`CODEAGENT_INSTALL_ROOT=${shellQuote(installRoot)} ${command}\n`);
      return 0;
    }
    process.stderr.write(`${ui.muted("Downloading and building the latest CodeAgent source…")}\n`);
    const install = await runCommand({
      command,
      env: {
        CODEAGENT_INSTALL_ROOT: installRoot,
        CODEAGENT_BIN_DIR: process.env.CODEAGENT_BIN_DIR ?? join(homedir(), ".local", "bin"),
      },
      timeoutMs: 900_000,
      maxBytes: 16 * 1024 * 1024,
    });
    const output = `${install.stdout}\n${install.stderr}`.trim();
    if (install.exitCode !== 0) {
      throw new CodeAgentError("IO", `Source upgrade failed (exit ${install.exitCode}):\n${output.slice(-3000)}`);
    }
    process.stdout.write(`${ui.success("✓")} ${BRAND.name} updated from main. Restart CodeAgent to use the new version.\n`);
    return 0;
  }
  process.stderr.write(`${ui.muted(`${BRAND.name} ${VERSION} · checking npm registry…`)}\n`);
  const view = await runCommand({ command: "npm view codeagent version", timeoutMs: 120_000 });
  if (view.exitCode !== 0) {
    throw new CodeAgentError("IO", `Cannot read the published version: ${(view.stderr || view.stdout).trim()}`, {
      hint: "Check network access, or install from source: npm install -g .",
    });
  }
  const latest = view.stdout.trim();
  if (!isValidVersion(latest)) {
    throw new CodeAgentError("IO", `npm returned an invalid version for codeagent: ${JSON.stringify(latest)}`);
  }
  if (compareVersions(latest, VERSION) <= 0 && !bool(args, "force")) {
    process.stdout.write(`${ui.success("✓")} ${BRAND.name} ${VERSION} is up to date (latest ${latest}).\n`);
    return 0;
  }
  const command = `npm install -g codeagent@${latest}`;
  if (dryRun) {
    process.stdout.write(`${ui.muted("Would run:")} ${command}\n`);
    return 0;
  }
  process.stderr.write(`${ui.muted(`installing ${latest}…`)}\n`);
  const install = await runCommand({ command, timeoutMs: 600_000, maxBytes: 8 * 1024 * 1024 });
  const output = `${install.stdout}\n${install.stderr}`.trim();
  if (install.exitCode !== 0) {
    throw new CodeAgentError("IO", `Upgrade failed (exit ${install.exitCode}):\n${output.slice(-2000)}`, {
      hint: command,
    });
  }
  process.stdout.write(`${ui.success("✓")} ${BRAND.name} upgraded ${VERSION} → ${latest}\n`);
  return 0;
}

export async function uninstallCommand(args: Args): Promise<number> {
  const purge = bool(args, "purge");
  if (!bool(args, "yes")) {
    const confirmed = await confirm(`Uninstall ${BRAND.name} (ca) from this machine?`);
    if (!confirmed) return 1;
  }
  const installRoot = localInstallRoot();
  const uninstallCommand = installRoot
    ? `npm uninstall --prefix ${shellQuote(installRoot)} codeagent`
    : "npm uninstall -g codeagent";
  const result = await runCommand({ command: uninstallCommand, timeoutMs: 300_000 });
  if (installRoot && result.exitCode === 0) {
    const binDir = process.env.CODEAGENT_BIN_DIR ?? join(homedir(), ".local", "bin");
    const launcher = join(binDir, "ca");
    if (existsSync(launcher)) {
      try {
        const contents = readFileSync(launcher, "utf8");
        if (contents.includes("CODEAGENT_INSTALL_ROOT=") && contents.includes("node_modules/codeagent/bin/ca.js")) {
          unlinkSync(launcher);
          process.stderr.write(`${ui.dim(`removed ${launcher}`)}\n`);
        } else {
          process.stderr.write(`${ui.warning("kept")} ${launcher}: it does not look like the CodeAgent installer launcher.\n`);
        }
      } catch (error) {
        process.stderr.write(`${ui.warning("could not remove launcher")} ${launcher}: ${String(error)}\n`);
      }
    }
  }
  if (result.exitCode !== 0) {
    process.stderr.write(`${ui.error("error:")} npm uninstall failed: ${(result.stderr || result.stdout).trim()}\n`);
  } else {
    process.stderr.write(`${ui.success("✓")} removed the ${BRAND.command} command.\n`);
  }
  if (purge) {
    if (!bool(args, "yes")) {
      const confirmed = await confirm("Also delete CodeAgent config, sessions and API keys? This cannot be undone.");
      if (!confirmed) {
        process.stderr.write(`${ui.muted("Kept user data.")}\n`);
        return 0;
      }
    }
    const paths = appPaths();
    for (const path of [paths.configDir, paths.dataDir, paths.cacheDir, paths.stateDir]) {
      if (existsSync(path)) {
        rmSync(path, { recursive: true, force: true });
        process.stderr.write(`${ui.dim(`removed ${path}`)}\n`);
      }
    }
  } else {
    process.stderr.write(`${ui.muted(`User data kept in ${appPaths().dataDir}. Use --purge to delete it.`)}\n`);
  }
  return 0;
}

export function maintenanceHelp(): string {
  return `Usage: ca upgrade [--dry-run] [--force]
       ca uninstall [--yes] [--purge]
       ca paths [--json]

  upgrade     Update from GitHub for source installs, or npm for global npm installs
  uninstall   Remove CodeAgent; --purge also deletes config, sessions and keys
  paths       Print config, data, database, auth and snapshot locations`;
}

export { flag };
