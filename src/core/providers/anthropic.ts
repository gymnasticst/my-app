import { HttpError, readSSE, withRetry } from "../../util/stream.js";
import { createLogger } from "../../util/log.js";
import type { Provider, ProviderEvent, ProviderMessage, StreamRequest } from "./types.js";
import { ProviderError } from "./types.js";
import { extractErrorMessage, providerMessage } from "./openai.js";

const log = createLogger("provider.anthropic");
const ANTHROPIC_VERSION = "2023-06-01";

export interface AnthropicProviderOptions {
  id: string;
  baseURL: string;
  apiKey?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

export class AnthropicProvider implements Provider {
  readonly id: string;
  readonly api = "anthropic" as const;
  readonly baseURL: string;
  readonly providerConfig?: undefined;
  private readonly apiKey?: string;
  private readonly headers: Record<string, string>;
  private readonly maxRetries: number;
  private readonly fetchImpl?: typeof fetch;

  constructor(options: AnthropicProviderOptions) {
    this.id = options.id;
    this.baseURL = options.baseURL.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.headers = options.headers ?? {};
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetchImpl;
  }

  private headersFor(request: StreamRequest): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream",
      "anthropic-version": ANTHROPIC_VERSION,
      ...this.headers,
      ...(request.extraHeaders ?? {}),
    };
    if (this.apiKey) headers["x-api-key"] = this.apiKey;
    return headers;
  }

  async *stream(request: StreamRequest): AsyncGenerator<ProviderEvent> {
    const fetchImpl = request.fetchImpl ?? this.fetchImpl ?? fetch;
    const signal = request.signal;
    const body: Record<string, unknown> = {
      model: request.model.id,
      max_tokens: request.maxTokens ?? request.model.maxTokens ?? Math.min(request.model.outputLimit, 16_000),
      messages: toAnthropicMessages(request.messages),
      stream: true,
    };
    if (request.system.trim()) body.system = request.system;
    if (request.tools.length) {
      body.tools = request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      }));
    }
    const temperature = request.temperature ?? request.model.temperature;
    if (temperature !== undefined) body.temperature = temperature;

    const response = await withRetry(
      async () => {
        const res = await fetchImpl(`${this.baseURL}/messages`, {
          method: "POST",
          headers: this.headersFor(request),
          body: JSON.stringify(body),
          signal,
        });
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          const message = extractErrorMessage(text) ?? `${res.status} ${res.statusText}`;
          const retryAfter = Number(res.headers.get("retry-after")) || undefined;
          throw new HttpError(res.status, message, text, retryAfter ? retryAfter * 1000 : undefined);
        }
        log.debug("stream opened", { provider: this.id, model: request.model.id });
        return res;
      },
      { retries: this.maxRetries, signal },
    ).catch((error) => {
      if (error instanceof HttpError) {
        throw new ProviderError(this.id, providerMessage(this.id, error.status, error.message), error.status, { cause: error });
      }
      throw error;
    });

    if (!response.body) throw new ProviderError(this.id, "Anthropic returned an empty body");

    let currentTool: { id: string; name: string; json: string } | undefined;
    let finishReason = "stop";
    let usage: { input?: number; output?: number } = {};

    try {
      for await (const data of readSSE(response.body, signal)) {
        let event: any;
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        switch (event.type) {
          case "message_start":
            usage.input = event.message?.usage?.input_tokens;
            continue;
          case "content_block_start": {
            const block = event.content_block;
            if (block?.type === "tool_use") currentTool = { id: block.id, name: block.name, json: "" };
            continue;
          }
          case "content_block_delta": {
            const delta = event.delta ?? {};
            if (delta.type === "text_delta" && typeof delta.text === "string") {
              yield { type: "text", text: delta.text };
            } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
              yield { type: "reasoning", text: delta.thinking };
            } else if (delta.type === "input_json_delta" && currentTool && typeof delta.partial_json === "string") {
              currentTool.json += delta.partial_json;
            }
            continue;
          }
          case "content_block_stop": {
            if (currentTool) {
              let input: unknown = {};
              if (currentTool.json.trim()) {
                try {
                  input = JSON.parse(currentTool.json);
                } catch {
                  throw new ProviderError(this.id, `Anthropic returned invalid tool arguments for "${currentTool.name}"`);
                }
              }
              yield { type: "tool_call", call: { id: currentTool.id, name: currentTool.name, input } };
              currentTool = undefined;
            }
            continue;
          }
          case "message_delta":
            if (event.delta?.stop_reason) finishReason = event.delta.stop_reason;
            if (event.usage?.output_tokens) usage.output = event.usage.output_tokens;
            continue;
          case "error":
            throw new ProviderError(this.id, event.error?.message ?? "Anthropic stream error");
          default:
            continue;
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(this.id, `${this.id}: ${error instanceof Error ? error.message : String(error)}`, undefined, {
        cause: error,
      });
    }

    yield { type: "usage", input: usage.input, output: usage.output };
    yield { type: "finish", reason: finishReason };
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const fetchImpl = this.fetchImpl ?? fetch;
    const res = await fetchImpl(`${this.baseURL}/models?limit=1000`, {
      method: "GET",
      headers: this.headersFor({} as StreamRequest),
      signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const detail = extractErrorMessage(body) ?? `${res.status} ${res.statusText}`;
      throw new ProviderError(this.id, providerMessage(this.id, res.status, `model listing failed: ${detail}`), res.status);
    }
    const data = (await res.json()) as { data?: { id?: string }[] };
    return [...new Set((data.data ?? [])
      .map((item) => item.id?.trim())
      .filter((id): id is string => Boolean(id)))].sort();
  }
}

type AnthropicBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export function toAnthropicMessages(
  messages: ProviderMessage[],
): { role: "user" | "assistant"; content: AnthropicBlock[] }[] {
  const out: { role: "user" | "assistant"; content: AnthropicBlock[] }[] = [];
  const push = (role: "user" | "assistant", blocks: AnthropicBlock[]) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };

  for (const message of messages) {
    if (message.role === "tool") {
      const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
      push("user", [
        {
          type: "tool_result",
          tool_use_id: message.toolCallId ?? "unknown",
          content: text || "(no output)",
          ...(message.isError ? { is_error: true } : {}),
        },
      ]);
      continue;
    }
    if (message.role === "assistant") {
      const blocks: AnthropicBlock[] = [];
      const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
      if (text) blocks.push({ type: "text", text });
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.input ?? {} });
      }
      push("assistant", blocks);
      continue;
    }
    const blocks: AnthropicBlock[] = message.content.map((part) =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.data } },
    );
    push("user", blocks);
  }
  return out;
}
