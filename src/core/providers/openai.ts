import { HttpError, readSSE, withRetry } from "../../util/stream.js";
import { createLogger } from "../../util/log.js";
import type { Provider, ProviderEvent, ProviderMessage, ProviderToolCall, StreamRequest, ToolDefinition } from "./types.js";
import { ProviderError } from "./types.js";

const log = createLogger("provider.openai");

export interface OpenAIProviderOptions {
  id: string;
  baseURL: string;
  apiKey?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

interface DeltaToolCall {
  id?: string;
  name?: string;
  arguments?: string;
}

export class OpenAIProvider implements Provider {
  readonly id: string;
  readonly api = "openai" as const;
  readonly baseURL: string;
  readonly providerConfig?: undefined;
  private readonly apiKey?: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl?: typeof fetch;

  constructor(options: OpenAIProviderOptions) {
    this.id = options.id;
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.headers = options.headers ?? {};
    this.timeoutMs = options.timeoutMs ?? 600_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetchImpl;
  }

  private headersFor(request: StreamRequest): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream",
      ...this.headers,
      ...(request.extraHeaders ?? {}),
    };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  private body(request: StreamRequest, includeStreamOptions: boolean): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: request.model.id,
      messages: toOpenAIMessages(request.system, request.messages),
      stream: true,
    };
    if (includeStreamOptions) body.stream_options = { include_usage: true };
    if (request.tools.length) {
      body.tools = request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      }));
      body.tool_choice = "auto";
    }
    const temperature = request.temperature ?? request.model.temperature;
    if (temperature !== undefined) body.temperature = temperature;
    const maxTokens = request.maxTokens ?? request.model.maxTokens;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;
    return body;
  }

  async *stream(request: StreamRequest): AsyncGenerator<ProviderEvent> {
    const fetchImpl = request.fetchImpl ?? this.fetchImpl ?? fetch;
    const signal = request.signal;
    let includeStreamOptions = true;
    let response: Response | undefined;

    for (;;) {
      try {
        const started = Date.now();
        response = await withRetry(
          async () => {
            const res = await fetchImpl(`${this.baseURL}/chat/completions`, {
              method: "POST",
              headers: this.headersFor(request),
              body: JSON.stringify(this.body(request, includeStreamOptions)),
              signal,
            });
            if (!res.ok) {
              const text = await res.text().catch(() => "");
              const message = extractErrorMessage(text) ?? `${res.status} ${res.statusText}`;
              const retryAfter = Number(res.headers.get("retry-after")) || undefined;
              throw new HttpError(res.status, message, text, retryAfter ? retryAfter * 1000 : undefined);
            }
            log.debug("stream opened", { provider: this.id, model: request.model.id, ms: Date.now() - started });
            return res;
          },
          {
            retries: this.maxRetries,
            signal,
            onRetry: (attempt, error, delay) =>
              log.warn("retrying provider request", {
                provider: this.id,
                attempt,
                delay: Math.round(delay),
                error: error instanceof Error ? error.message : String(error),
              }),
          },
        );
        break;
      } catch (error) {
        if (error instanceof HttpError && error.status === 400 && includeStreamOptions && /stream_options/i.test(error.body ?? "")) {
          includeStreamOptions = false;
          continue;
        }
        throw this.wrap(error);
      }
    }

    if (!response.body) throw new ProviderError(this.id, "Provider returned an empty response body");

    const toolCalls = new Map<number, DeltaToolCall>();
    let finishReason = "";
    let usage: { input?: number; output?: number } | undefined;

    try {
      for await (const data of readSSE(response.body, signal)) {
        let parsed: any;
        try {
          parsed = JSON.parse(data);
        } catch {
          log.warn("ignoring malformed SSE chunk", { provider: this.id });
          continue;
        }
        if (parsed.error) {
          throw new ProviderError(this.id, parsed.error.message ?? "Provider stream error");
        }
        if (parsed.usage) {
          usage = { input: parsed.usage.prompt_tokens, output: parsed.usage.completion_tokens };
        }
        const choice = parsed.choices?.[0];
        if (!choice) continue;
        const delta = choice.delta ?? {};
        if (typeof delta.content === "string" && delta.content.length > 0) {
          yield { type: "text", text: delta.content };
        }
        const reasoning = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoning === "string" && reasoning.length > 0) {
          yield { type: "reasoning", text: reasoning };
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const part of delta.tool_calls) {
            const index = typeof part.index === "number" ? part.index : 0;
            const current = toolCalls.get(index) ?? {};
            if (part.id) current.id = part.id;
            if (part.function?.name) current.name = (current.name ?? "") + part.function.name;
            if (part.function?.arguments) current.arguments = (current.arguments ?? "") + part.function.arguments;
            toolCalls.set(index, current);
          }
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      throw this.wrap(error);
    }

    if (usage) yield { type: "usage", input: usage.input, output: usage.output };
    for (const [, call] of [...toolCalls.entries()].sort((a, b) => a[0] - b[0])) {
      if (!call.name) continue;
      yield {
        type: "tool_call",
        call: {
          id: call.id ?? `call_${Math.random().toString(36).slice(2, 10)}`,
          name: call.name,
          input: parseArguments(call.arguments, this.id, call.name),
        },
      };
    }
    yield { type: "finish", reason: finishReason || (toolCalls.size ? "tool_calls" : "stop") };
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const fetchImpl = this.fetchImpl ?? fetch;
    const headers: Record<string, string> = { ...this.headers };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    let res: Response;
    try {
      res = await fetchImpl(`${this.baseURL}/models`, { method: "GET", headers, signal });
    } catch (error) {
      if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
        throw error;
      }
      throw new ProviderError(
        this.id,
        `${this.id}: could not reach ${this.baseURL} while listing models: ${describeNetworkFailure(error)}`,
        undefined,
        { cause: error },
      );
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const detail = extractErrorMessage(body) ?? `${res.status} ${res.statusText}`;
      throw new ProviderError(this.id, providerMessage(this.id, res.status, `model listing failed: ${detail}`), res.status);
    }
    const data = (await res.json()) as { data?: { id?: string }[]; models?: { id?: string }[] };
    return [...new Set((data.data ?? data.models ?? [])
      .map((item) => item.id?.trim())
      .filter((id): id is string => Boolean(id)))].sort();
  }

  private wrap(error: unknown): Error {
    if (error instanceof ProviderError) return error;
    if (error instanceof HttpError) {
      return new ProviderError(this.id, providerMessage(this.id, error.status, error.message), error.status, { cause: error });
    }
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return error;
    return new ProviderError(this.id, `${this.id}: ${error instanceof Error ? error.message : String(error)}`, undefined, {
      cause: error,
    });
  }
}

export function toOpenAIMessages(system: string, messages: ProviderMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (system.trim()) out.push({ role: "system", content: system });
  for (const message of messages) {
    if (message.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: message.toolCallId ?? "unknown",
        content: message.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
      });
      continue;
    }
    if (message.role === "assistant") {
      const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
      const entry: Record<string, unknown> = { role: "assistant" };
      if (text) entry.content = text;
      if (message.toolCalls?.length) {
        entry.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
        }));
        if (!text) entry.content = null;
      }
      out.push(entry);
      continue;
    }
    const parts = message.content;
    if (parts.length === 1 && parts[0]!.type === "text") {
      out.push({ role: "user", content: parts[0]!.text });
    } else {
      out.push({
        role: "user",
        content: parts.map((part) =>
          part.type === "text"
            ? { type: "text", text: part.text }
            : { type: "image_url", image_url: { url: `data:${part.mediaType};base64,${part.data}` } },
        ),
      });
    }
  }
  return out;
}

export function parseArguments(raw: string | undefined, provider: string, tool: string): unknown {
  if (!raw || !raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new ProviderError(provider, `${provider} returned invalid JSON arguments for tool "${tool}"`);
  }
}

function describeNetworkFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const details = [error.message];
  let cause: unknown = error.cause;
  const seen = new Set<unknown>();
  for (let depth = 0; cause && depth < 3 && !seen.has(cause); depth += 1) {
    seen.add(cause);
    if (typeof cause !== "object") {
      details.push(String(cause));
      break;
    }
    const value = cause as {
      message?: unknown;
      code?: unknown;
      syscall?: unknown;
      hostname?: unknown;
      address?: unknown;
      port?: unknown;
      cause?: unknown;
    };
    if (typeof value.message === "string" && value.message && !details.includes(value.message)) {
      details.push(value.message);
    }
    for (const key of ["code", "syscall", "hostname", "address", "port"] as const) {
      const item = value[key];
      if ((typeof item === "string" && item) || (typeof item === "number" && Number.isFinite(item))) {
        details.push(`${key}=${item}`);
      }
    }
    cause = value.cause;
  }
  return [...new Set(details)].join(" · ");
}

export function extractErrorMessage(body: string): string | undefined {
  if (!body) return undefined;
  try {
    const parsed = JSON.parse(body);
    return parsed?.error?.message ?? parsed?.message ?? undefined;
  } catch {
    return body.slice(0, 500);
  }
}

export function providerMessage(provider: string, status: number, detail: string): string {
  if (status === 401 || status === 403) {
    return `${provider}: authentication failed (${status}). Run \`ca auth login ${provider}\` or check the API key and environment variables.`;
  }
  if (status === 429) return `${provider}: rate limited (429). Retried with backoff; try again shortly.`;
  if (status === 404) return `${provider}: not found (404). Check the base URL and model id. ${detail}`;
  return `${provider}: request failed (${status}): ${detail}`;
}

export type { ToolDefinition };
