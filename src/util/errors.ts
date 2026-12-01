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

export class CodeAgentError extends Error {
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
    this.name = "CodeAgentError";
    this.code = code;
    this.exitCode = options.exitCode ?? (code === "USAGE" ? 2 : code === "ABORTED" ? 130 : 1);
    this.details = options.details;
    this.hint = options.hint;
  }
}

export function isCodeAgentError(error: unknown): error is CodeAgentError {
  return error instanceof CodeAgentError;
}

export function errorMessage(error: unknown): string {
  if (isCodeAgentError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

export class AbortedError extends CodeAgentError {
  constructor(message = "Operation aborted") {
    super("ABORTED", message);
    this.name = "AbortedError";
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortedError();
}

// Backwards-compatible aliases for internal modules being migrated.
export { CodeAgentError as FerroError };
export const isFerroError = isCodeAgentError;
