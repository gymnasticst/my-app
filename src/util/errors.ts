export type ErrorCode =
  | "USAGE"
  | "CONFIG"
  | "AUTH"
  | "PROVIDER"
  | "PERMISSION"
  | "SESSION"
  | "TOOL"
  | "MCP"
  | "PLUGIN"
  | "IO"
  | "ABORTED"
  | "INTERNAL";

export class FerroError extends Error {
  readonly code: ErrorCode;
  readonly exitCode: number;
  readonly details?: unknown;
  readonly hint?: string;

  constructor(
    code: ErrorCode,
    message: string,
    options: { exitCode?: number; details?: unknown; hint?: string; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "FerroError";
    this.code = code;
    this.exitCode = options.exitCode ?? (code === "USAGE" ? 2 : code === "ABORTED" ? 130 : 1);
    this.details = options.details;
    this.hint = options.hint;
  }
}

export function isFerroError(error: unknown): error is FerroError {
  return error instanceof FerroError;
}

export function errorMessage(error: unknown): string {
  if (isFerroError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

export class AbortedError extends FerroError {
  constructor(message = "Operation aborted") {
    super("ABORTED", message);
    this.name = "AbortedError";
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortedError();
}
