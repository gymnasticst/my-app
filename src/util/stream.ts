import { AbortedError } from "./errors.js";

/** Parse a Server-Sent-Events response body into `data:` payload strings. */
export async function* readSSE(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal?.aborted) throw new AbortedError();
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf("\n")) !== -1) {
        let line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line === "") continue;
        if (line.startsWith(":")) continue;
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trimStart();
        if (data === "[DONE]") return;
        yield data;
      }
    }
    if (buffer.trim()) {
      const line = buffer.trim();
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        if (data !== "[DONE]") yield data;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // stream already closed
    }
  }
}

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
  shouldRetry?: (error: unknown) => boolean;
}

export class HttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly body?: string;
  constructor(status: number, message: string, body?: string, retryAfterMs?: number) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
  }
}

export function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.status === 429 || error.status === 408 || error.status === 409 || error.status >= 500;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError") return false;
    return /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|network/i.test(error.message);
  }
  return false;
}

export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new AbortedError();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const retries = options.retries ?? 3;
  const base = options.baseDelayMs ?? 400;
  const max = options.maxDelayMs ?? 8000;
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (error) {
      const retryable = options.shouldRetry ? options.shouldRetry(error) : isRetryable(error);
      if (attempt >= retries || !retryable || options.signal?.aborted) throw error;
      const retryAfter = error instanceof HttpError ? error.retryAfterMs : undefined;
      const backoff = Math.min(max, base * 2 ** attempt) * (0.5 + Math.random());
      const delay = retryAfter ?? backoff;
      attempt += 1;
      options.onRetry?.(attempt, error, delay);
      await sleep(delay, options.signal);
    }
  }
}

export function combineSignals(timeoutMs: number | undefined, signal: AbortSignal | undefined): AbortSignal {
  const signals: AbortSignal[] = [];
  if (signal) signals.push(signal);
  if (timeoutMs && timeoutMs > 0) signals.push(AbortSignal.timeout(timeoutMs));
  if (signals.length === 0) return new AbortController().signal;
  if (signals.length === 1) return signals[0]!;
  return AbortSignal.any(signals);
}
