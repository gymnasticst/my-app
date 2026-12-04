import { Effect, ManagedRuntime, Stream } from "effect";
import type { Config } from "../config/schema.js";
import * as Model from "../../../packages/core/src/model.js";
import { Provider as ProviderSchema } from "../../../packages/schema/src/provider.js";
import * as IntegrationRuntime from "../../../packages/core/src/integration-runtime.js";
import * as CredentialStore from "../../../packages/core/src/credential-store.js";
import * as ModelRuntime from "../../../packages/core/src/model-runtime.js";
import * as AIRuntime from "../../../packages/core/src/ai-runtime.js";
import type { ProviderEvent, StreamRequest } from "./types.js";
import { toProviderCoreConfig } from "./provider-core-config.js";

export interface ProviderCoreModel {
  providerID: string;
  id: string;
  name: string;
  context: number;
  output: number;
  tools: boolean;
  input: readonly string[];
}

export interface ProviderCoreIntegration {
  id: string;
  name: string;
  methods: readonly IntegrationRuntime.Method[];
  connections: readonly IntegrationRuntime.Info["connections"][number][];
}

export interface ProviderCoreProviderStreamInput {
  modelRef: string;
  request: Omit<StreamRequest, "model">;
  onEvent(event: ProviderEvent): void;
}

export interface ProviderCoreStreamInput {
  /** Canonical provider/model/variant reference from the OpenCode-derived model catalog. */
  model: Model.Ref;
  /** Request payload consumed by the pinned @opencode/ai runtime. */
  request: Readonly<Record<string, unknown>>;
  /** Receives each upstream event as it arrives; events are never buffered into a full response. */
  onEvent(event: unknown): void;
}

export interface ProviderCoreRuntime {
  listModels(providerID?: string): Promise<ProviderCoreModel[]>;
  listIntegrations(): Promise<ProviderCoreIntegration[]>;
  stream(input: ProviderCoreStreamInput): Promise<void>;
  streamProvider(input: ProviderCoreProviderStreamInput): Promise<void>;
  saveKey(providerID: string, key: string, label?: string): Promise<void>;
  activateCredential(credentialID: string): Promise<void>;
  removeCredential(credentialID: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Owns the OpenCode-derived provider, model and integration services used by
 * the application. Credentials are persisted by CredentialStore; API keys are
 * never copied into the provider configuration document.
 */
export function createProviderCoreRuntime(input: {
  config: Config;
  directory?: string;
  model?: string;
}): ProviderCoreRuntime {
  const currentConfig = () => toProviderCoreConfig(input.config, input.model ?? input.config.model);
  const fingerprint = (config: ReturnType<typeof currentConfig>) => JSON.stringify(config);
  const makeManaged = (config: ReturnType<typeof currentConfig>) => ManagedRuntime.make(ModelRuntime.live({
    directory: input.directory,
    config,
  }));
  let managed = makeManaged(currentConfig());
  let configFingerprint = fingerprint(currentConfig());
  let activeRuns = 0;
  let refreshTask: Promise<void> | undefined;
  const retired: Array<typeof managed> = [];

  const disposeRetired = async () => {
    const previous = retired.splice(0);
    await Promise.all(previous.map((runtime) => runtime.dispose()));
  };

  const ensureCurrent = async (): Promise<void> => {
    const next = currentConfig();
    const nextFingerprint = fingerprint(next);
    if (nextFingerprint === configFingerprint) return;
    if (!refreshTask) {
      refreshTask = (async () => {
        const latest = currentConfig();
        const latestFingerprint = fingerprint(latest);
        if (latestFingerprint === configFingerprint) return;
        const previous = managed;
        managed = makeManaged(latest);
        configFingerprint = latestFingerprint;
        retired.push(previous);
        if (activeRuns === 0) await disposeRetired();
      })().finally(() => {
        refreshTask = undefined;
      });
    }
    await refreshTask;
    if (fingerprint(currentConfig()) !== configFingerprint) await ensureCurrent();
  };

  // The managed layer provides every service required by ModelRuntime.live.
  // Retired runtimes are disposed only after their in-flight requests finish.
  const run = async <A, E>(effect: Effect.Effect<A, E, any>): Promise<A> => {
    await ensureCurrent();
    const runtime = managed;
    activeRuns++;
    try {
      return await runtime.runPromise(effect);
    } finally {
      activeRuns--;
      if (activeRuns === 0) await disposeRetired();
    }
  };

  return {
    listModels: (providerID) => run(Effect.gen(function* () {
      const models = yield* Model.Service.pipe(Effect.flatMap((service) => service.available()));
      return models
        .filter((model) => !providerID || model.providerID === providerID)
        .map((model) => ({
          providerID: model.providerID,
          id: model.id,
          name: model.name,
          context: model.limit.context,
          output: model.limit.output,
          tools: model.capabilities.tools,
          input: [...model.capabilities.input],
        }))
        .sort((left, right) => left.providerID.localeCompare(right.providerID) || left.id.localeCompare(right.id));
    })),
    listIntegrations: () => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service.pipe(Effect.flatMap((service) => service.list()));
      return integrations.map((integration) => ({
        id: integration.id,
        name: integration.name,
        methods: integration.methods,
        connections: integration.connections,
      }));
    })),
    stream: (input) => run(Effect.gen(function* () {
      const models = yield* ModelRuntime.Service;
      yield* Stream.runForEach(
        models.stream({ model: input.model, request: input.request }),
        (event) => Effect.sync(() => input.onEvent(event)),
      );
    })),
    streamProvider: (input) => run(Effect.gen(function* () {
      const slash = input.modelRef.indexOf("/");
      if (slash <= 0 || slash === input.modelRef.length - 1) {
        return yield* Effect.fail(new Error(`Invalid model reference: ${input.modelRef}`));
      }
      const providerID = input.modelRef.slice(0, slash);
      const requested = input.modelRef.slice(slash + 1);
      const hash = requested.indexOf("#");
      const modelID = hash < 0 ? requested : requested.slice(0, hash);
      const variant = hash < 0 ? undefined : requested.slice(hash + 1);
      if (!modelID || (hash >= 0 && !variant)) {
        return yield* Effect.fail(new Error(`Invalid model reference: ${input.modelRef}`));
      }
      const model = Model.Ref.make({
        providerID: ProviderSchema.ID.make(providerID),
        id: Model.ID.make(modelID),
        ...(variant ? { variant: Model.VariantID.make(variant) } : {}),
      });
      const ai = yield* AIRuntime.Service;
      const api = ai.effect;
      if (!api) return yield* Effect.fail(new Error("@opencode/ai/effect is unavailable"));
      const messages = input.request.messages.map((message) => {
        const content = message.content.map((part) => part.type === "text"
          ? api.TextPart.make(part.text)
          : { type: "media", media: api.Media.base64(part.data, part.mediaType) });
        if (message.role === "user") return api.Message.make({ role: "user", content });
        if (message.role === "assistant") {
          return api.Message.make({
            role: "assistant",
            content: [
              ...content,
              ...(message.toolCalls ?? []).map((call) => api.ToolCallPart.make({
                id: call.id,
                name: call.name,
                input: call.input,
              })),
            ],
          });
        }
        const result = api.ToolResultPart.make({
          id: message.toolCallId ?? "unknown-tool-call",
          name: message.toolName ?? "unknown-tool",
          result: content.map((part) => (part as { text?: string }).text ?? "").join("\n"),
          resultType: message.isError ? "error" : "text",
        });
        return api.Message.make({ role: "tool", content: [result] });
      });
      const tools = input.request.tools.map((tool) => {
        if (!api.ToolDefinition) throw new Error("@opencode/ai/effect does not expose ToolDefinition.make");
        return api.ToolDefinition.make({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        });
      });
      const request = {
        system: input.request.system,
        messages,
        tools,
        ...(input.request.temperature === undefined ? {} : { temperature: input.request.temperature }),
        ...(input.request.maxTokens === undefined ? {} : { maxTokens: input.request.maxTokens }),
        ...(input.request.extraHeaders ? { http: { headers: input.request.extraHeaders } } : {}),
      };
      const runtime = yield* ModelRuntime.Service;
      yield* Stream.runForEach(
        runtime.stream({ model, request, options: { signal: input.request.signal } }),
        (raw) => Effect.sync(() => {
          if (typeof raw !== "object" || raw === null) return;
          const event = raw as Record<string, unknown>;
          if (event.type === "text-delta" && typeof event.text === "string") {
            input.onEvent({ type: "text", text: event.text });
          } else if (event.type === "reasoning-delta" && typeof event.text === "string") {
            input.onEvent({ type: "reasoning", text: event.text });
          } else if (event.type === "tool-call" && typeof event.id === "string" && typeof event.name === "string") {
            input.onEvent({ type: "tool_call", call: { id: event.id, name: event.name, input: event.input ?? {} } });
          } else if (event.type === "finish") {
            const usage = event.usage;
            if (typeof usage === "object" && usage !== null) {
              const counts = usage as Record<string, unknown>;
              const inputTokens = typeof counts.inputTokens === "number" ? counts.inputTokens : undefined;
              const outputTokens = typeof counts.outputTokens === "number" ? counts.outputTokens : undefined;
              if (inputTokens !== undefined || outputTokens !== undefined) {
                input.onEvent({ type: "usage", input: inputTokens, output: outputTokens });
              }
            }
            input.onEvent({ type: "finish", reason: typeof event.reason === "string" ? event.reason : "unknown" });
          } else if (event.type === "tool-input-error") {
            throw new Error(`Invalid tool input for ${String(event.name ?? "tool")}: ${String(event.raw ?? "unknown")}`);
          }
        }),
      );
    })),
    saveKey: (providerID, key, label) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      const integrationID = IntegrationRuntime.ID.make(providerID);
      const active = yield* integrations.connection.active(integrationID);
      if (active) {
        const credential = yield* integrations.connection.resolve(active);
        if (credential?.type === "key" && credential.key === key.trim()) return;
      }
      yield* integrations.connection.key({
        integrationID,
        key,
        ...(label ? { label } : {}),
      });
    })).then(() => undefined),
    activateCredential: (credentialID) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      yield* integrations.connection.activate(
        CredentialStore.ID.make(credentialID),
      );
    })).then(() => undefined),
    removeCredential: (credentialID) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      yield* integrations.connection.remove(
        CredentialStore.ID.make(credentialID),
      );
    })).then(() => undefined),
    close: async () => {
      await managed.dispose();
      await disposeRetired();
    },
  };
}
