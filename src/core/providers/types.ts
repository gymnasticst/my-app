import type { ProviderConfig } from "../config/schema.js";

export interface ProviderModel {
  provider: string;
  id: string;
  ref: string;
  name: string;
  contextLimit: number;
  outputLimit: number;
  temperature?: number;
  maxTokens?: number;
  toolCall: boolean;
  reasoning: boolean;
  attachment: boolean;
}

export type ProviderContent =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string };

export interface ProviderToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface ProviderMessage {
  role: "user" | "assistant" | "tool";
  content: ProviderContent[];
  toolCalls?: ProviderToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface StreamRequest {
  model: ProviderModel;
  system: string;
  messages: ProviderMessage[];
  tools: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  extraHeaders?: Record<string, string>;
}

export type ProviderEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_call"; call: ProviderToolCall }
  | { type: "usage"; input?: number; output?: number }
  | { type: "finish"; reason: string };

export interface Provider {
  readonly id: string;
  readonly api: "openai" | "anthropic";
  readonly baseURL: string;
  readonly providerConfig?: ProviderConfig;
  stream(request: StreamRequest): AsyncGenerator<ProviderEvent>;
  listModels(signal?: AbortSignal): Promise<string[]>;
}

export interface ProviderInfo {
  id: string;
  name: string;
  api: "openai" | "anthropic";
  baseURL: string;
  configured: boolean;
  credentialSource?: string;
  models: string[];
  builtin: boolean;
  local: boolean;
}

export class ProviderError extends Error {
  readonly provider: string;
  readonly status?: number;
  constructor(provider: string, message: string, status?: number, options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = "ProviderError";
    this.provider = provider;
    this.status = status;
  }
}
