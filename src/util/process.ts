import { spawn } from "node:child_process";
import { constants } from "node:os";

export interface RunOptions {
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  /** When false, do not inherit the parent process environment. */
  inheritEnv?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxBytes?: number;
  onData?: (chunk: string, stream: "stdout" | "stderr") => void;
  shell?: string;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  truncated: boolean;
}

const MAX_BYTES = 4 * 1024 * 1024;

export function runCommand(options: RunOptions): Promise<RunResult> {
  const started = Date.now();
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  let stdout = "";
  let stderr = "";
  let outBytes = 0;
  let errBytes = 0;
  let truncated = false;

  return new Promise<RunResult>((resolve) => {
    if (options.signal?.aborted) {
      resolve({ stdout: "", stderr: "", exitCode: null, signal: null, timedOut: false, aborted: true, durationMs: 0, truncated: false });
      return;
    }
    const isWindows = process.platform === "win32";
    const child = spawn(options.command, {
      cwd: options.cwd,
      env: options.inheritEnv === false ? (options.env ?? {}) : { ...process.env, ...(options.env ?? {}) },
      shell: options.shell ?? (isWindows ? process.env.ComSpec ?? "cmd.exe" : "/bin/bash"),
      detached: !isWindows,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let finished = false;
    let timedOut = false;
    let aborted = false;
    let killTimer: NodeJS.Timeout | undefined;

    const killTree = () => {
      if (finished) return;
      try {
        if (!isWindows && child.pid) process.kill(-child.pid, "SIGTERM");
        else child.kill("SIGTERM");
      } catch {
        try {
          child.kill("SIGTERM");
        } catch {
          // already gone
        }
      }
      killTimer = setTimeout(() => {
        try {
          if (!isWindows && child.pid) process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {
          // already gone
        }
      }, 2000);
      killTimer.unref?.();
    };

    const onAbort = () => {
      aborted = true;
      killTree();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    let timeout: NodeJS.Timeout | undefined;
    if (options.timeoutMs && options.timeoutMs > 0) {
      timeout = setTimeout(() => {
        timedOut = true;
        killTree();
      }, options.timeoutMs);
    }

    const append = (chunk: Buffer, stream: "stdout" | "stderr") => {
      const text = chunk.toString("utf8");
      const used = stream === "stdout" ? outBytes : errBytes;
      const room = Math.max(0, maxBytes - used);
      if (room <= 0) {
        truncated = true;
        return;
      }
      let part = text;
      if (Buffer.byteLength(text) > room) {
        part = text.slice(0, room);
        truncated = true;
      }
      if (stream === "stdout") {
        stdout += part;
        outBytes += Buffer.byteLength(part);
      } else {
        stderr += part;
        errBytes += Buffer.byteLength(part);
      }
      options.onData?.(part, stream);
    };

    child.stdout?.on("data", (chunk: Buffer) => append(chunk, "stdout"));
    child.stderr?.on("data", (chunk: Buffer) => append(chunk, "stderr"));

    child.on("error", (error) => {
      if (finished) return;
      finished = true;
      cleanup();
      stderr += `\n${error.message}`;
      resolve({
        stdout,
        stderr,
        exitCode: 127,
        signal: null,
        timedOut,
        aborted,
        durationMs: Date.now() - started,
        truncated,
      });
    });

    child.on("close", (code, signal) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve({
        stdout,
        stderr,
        exitCode: code,
        signal,
        timedOut,
        aborted,
        durationMs: Date.now() - started,
        truncated,
      });
    });

    const cleanup = () => {
      if (timeout) clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener("abort", onAbort);
    };
  });
}

export async function which(binary: string): Promise<string | undefined> {
  const command = process.platform === "win32" ? `where ${binary}` : `command -v ${binary}`;
  const result = await runCommand({ command, timeoutMs: 5000 });
  if (result.exitCode !== 0) return undefined;
  return result.stdout.split(/\r?\n/).find(Boolean)?.trim();
}

export function isAbortError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      ("name" in error && (error.name === "AbortError" || error.name === "TimeoutError")),
  );
}

export const signals = constants.signals;
