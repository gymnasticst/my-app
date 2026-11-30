import { existsSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { FerroError } from "./errors.js";
import { which } from "./process.js";

const MINIMAL_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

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

function cleanEnvironment(home: string): Record<string, string> {
  return {
    PATH: MINIMAL_PATH,
    HOME: home,
    TMPDIR: home,
    LANG: "C.UTF-8",
  };
}

export function buildLinuxSandboxCommand(
  binary: string,
  command: string,
  directory: string,
  network = false,
): SandboxCommand {
  const args = [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
  ];
  if (!network) args.push("--unshare-net");

  // The host filesystem is read-only. User homes, host runtime state and
  // temporary directories are masked; only the selected project is writable.
  args.push("--ro-bind", "/", "/");
  for (const path of ["/home", "/root", "/run", "/var/run", "/var/tmp", "/tmp"]) {
    if (existsSync(path)) args.push("--tmpfs", path);
  }
  args.push(
    "--dev", "/dev",
    "--proc", "/proc",
    "--dir", "/workspace",
    "--bind", resolve(directory), "/workspace",
    "--chdir", "/workspace",
    "--clearenv",
    "--setenv", "PATH", MINIMAL_PATH,
    "--setenv", "HOME", "/tmp",
    "--setenv", "TMPDIR", "/tmp",
    "--setenv", "LANG", "C.UTF-8",
    "--",
    "/bin/bash",
    "-lc",
    command,
  );

  return {
    command: [shellQuote(binary), ...args.map(shellQuote)].join(" "),
    cwd: resolve(directory),
    env: cleanEnvironment("/tmp"),
    inheritEnv: false,
  };
}

export function buildSeatbeltSandboxCommand(
  binary: string,
  command: string,
  directory: string,
  network = false,
  runtimeDirectory = dirname(process.execPath),
): SandboxCommand {
  const cwd = resolve(directory);
  const readPaths = [
    "/System",
    "/usr",
    "/bin",
    "/sbin",
    "/Library/Developer",
    "/opt/homebrew",
    "/usr/local",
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
      throw new FerroError("CONFIG", "Sandbox mode requires bubblewrap (bwrap).", {
        hint: "Install it with your system package manager (for example: sudo apt install bubblewrap), then retry.",
      });
    }
    return buildLinuxSandboxCommand(binary, command, directory, network);
  }

  if (process.platform === "darwin") {
    const binary = await which("sandbox-exec");
    if (!binary) {
      throw new FerroError("CONFIG", "Sandbox mode requires macOS sandbox-exec (Seatbelt).");
    }
    return buildSeatbeltSandboxCommand(binary, command, directory, network);
  }

  throw new FerroError("CONFIG", "The shell sandbox currently supports Linux (bubblewrap) and macOS (Seatbelt) only.", {
    hint: "On Windows, use WSL and run Ferro inside Linux.",
  });
}

export function isWithinSandboxRoot(root: string, candidate: string): boolean {
  const relativePath = resolve(candidate).slice(resolve(root).length);
  return relativePath === "" || relativePath.startsWith(sep);
}
