import { existsSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { CodeAgentError } from "./errors.js";
import { which } from "./process.js";

const MINIMAL_PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

export interface SandboxCommand {
  command: string;
  cwd: string;
  env: Record<string, string>;
  inheritEnv: false;
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function seatbeltQuote(value: string): string {
  return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function canonicalDirectory(directory: string): string {
  try {
    return realpathSync.native(directory);
  } catch {
    throw new CodeAgentError("CONFIG", `Sandbox project directory does not exist: ${directory}`);
  }
}

function cleanEnvironment(home: string): Record<string, string> {
  return {
    PATH: MINIMAL_PATH,
    HOME: home,
    TMPDIR: home,
    LANG: "C.UTF-8",
    TERM: process.env.TERM ?? "xterm-256color",
  };
}

/**
 * Build a bubblewrap command with a read-only system root and a single
 * writable project mount. User home directories are not exposed to the child.
 * Network namespaces are isolated unless the caller explicitly opts in.
 */
export function buildLinuxSandboxCommand(
  binary: string,
  command: string,
  directory: string,
  network = false,
): SandboxCommand {
  const cwd = canonicalDirectory(directory);
  const args = [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
  ];
  if (!network) args.push("--unshare-net");

  for (const source of ["/usr", "/etc", "/opt"]) {
    if (existsSync(source)) args.push("--ro-bind", source, source);
  }

  // Most Linux distributions use these compatibility symlinks into /usr.
  args.push("--symlink", "usr/bin", "/bin");
  if (existsSync("/usr/sbin")) args.push("--symlink", "usr/sbin", "/sbin");
  if (existsSync("/usr/lib")) args.push("--symlink", "usr/lib", "/lib");
  if (existsSync("/usr/lib64")) args.push("--symlink", "usr/lib64", "/lib64");

  args.push(
    "--dev", "/dev",
    "--proc", "/proc",
    "--tmpfs", "/tmp",
    "--dir", "/workspace",
    "--bind", cwd, "/workspace",
    "--chdir", "/workspace",
    "--clearenv",
    "--setenv", "PATH", MINIMAL_PATH,
    "--setenv", "HOME", "/tmp",
    "--setenv", "TMPDIR", "/tmp",
    "--setenv", "LANG", "C.UTF-8",
    "--setenv", "TERM", process.env.TERM ?? "xterm-256color",
    "--",
    "/bin/bash",
    "-lc",
    command,
  );

  return {
    command: [shellQuote(binary), ...args.map(shellQuote)].join(" "),
    cwd,
    env: cleanEnvironment("/tmp"),
    inheritEnv: false,
  };
}

/**
 * macOS Seatbelt profile. Writes are limited to the project and private temp;
 * network is denied unless explicitly enabled.
 */
export function buildSeatbeltSandboxCommand(
  binary: string,
  command: string,
  directory: string,
  network = false,
  runtimeDirectory = dirname(process.execPath),
): SandboxCommand {
  const cwd = canonicalDirectory(directory);
  const readPaths = [
    "/System",
    "/usr",
    "/bin",
    "/sbin",
    "/Library/Developer",
    "/Library/Frameworks",
    "/opt/homebrew",
    "/usr/local",
    "/private/etc",
    "/private/tmp",
    runtimeDirectory,
  ].filter((path, index, values) => existsSync(path) && values.indexOf(path) === index);
  const readRules = readPaths.map((path) => `(subpath ${seatbeltQuote(path)})`).join(" ");
  const profile = [
    "(version 1)",
    "(deny default)",
    "(allow process*)",
    "(allow sysctl-read)",
    "(allow file-read-metadata)",
    `(allow file-read* ${readRules} (subpath ${seatbeltQuote(cwd)}))`,
    `(allow file-write* (subpath ${seatbeltQuote(cwd)}) (subpath "/private/tmp"))`,
    network ? "(allow network*)" : "(deny network*)",
  ].join("\n");
  return {
    command: [
      shellQuote(binary),
      "-p",
      shellQuote(profile),
      "/bin/bash",
      "-lc",
      shellQuote(command),
    ].join(" "),
    cwd,
    env: cleanEnvironment("/private/tmp"),
    inheritEnv: false,
  };
}

export async function sandboxCommand(
  command: string,
  directory: string,
  network = false,
): Promise<SandboxCommand> {
  if (process.platform === "linux") {
    const binary = await which("bwrap");
    if (!binary) {
      throw new CodeAgentError("CONFIG", "Sandbox mode requires bubblewrap (bwrap).", {
        hint: "Install it with your system package manager (for example: sudo apt install bubblewrap), then retry.",
      });
    }
    return buildLinuxSandboxCommand(binary, command, directory, network);
  }

  if (process.platform === "darwin") {
    const binary = await which("sandbox-exec");
    if (!binary) {
      throw new CodeAgentError("CONFIG", "Sandbox mode requires macOS sandbox-exec (Seatbelt).");
    }
    return buildSeatbeltSandboxCommand(binary, command, directory, network);
  }

  throw new CodeAgentError("CONFIG", "The shell sandbox currently supports Linux (bubblewrap) and macOS (Seatbelt) only.", {
    hint: "On Windows, use WSL and run CodeAgent inside Linux.",
  });
}

export function isWithinSandboxRoot(root: string, candidate: string): boolean {
  const relativePath = relative(resolve(root), resolve(candidate));
  return relativePath === "" || (relativePath !== ".." && !relativePath.startsWith(".." + sep) && !relativePath.startsWith(sep));
}
