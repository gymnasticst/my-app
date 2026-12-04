import { Effect, ManagedRuntime, Stream } from "effect";
import type { Config } from "../config/schema.js";
import * as Model from "#codeagent-core/model";
import { Provider as ProviderSchema } from "#codeagent-schema/provider";
import { Integration as IntegrationSchema } from "#codeagent-schema/integration";
import * as IntegrationRuntime from "#codeagent-core/integration-runtime";
import * as CredentialStore from "#codeagent-core/credential-store";
import * as ModelRuntime from "#codeagent-core/model-runtime";
import type { ProviderEvent, StreamRequest } from "./types.js";
import { toProviderCoreConfig } from "./provider-core-config.js";
import { loadModelsDevCatalog } from "./models-dev.js";
import { discoverConfiguredProviderModels } from "./custom.js";

export interface ProviderCoreModel {
  providerID: string;
  id: string;
  ref: string;
  name: string;
  context: number;
  output: number;
  tools: boolean;
  attachment: boolean;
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

export type ProviderCoreIntegrationRegistration = Parameters<IntegrationRuntime.Interface["register"]>[0];

export interface ProviderCoreRuntime {
  listModels(providerID?: string): Promise<ProviderCoreModel[]>;
  hasModel(modelRef: string): Promise<boolean>;
  resolveModel(modelRef: string): Promise<ProviderCoreModel>;
  disconnect(providerID: string): Promise<boolean>;
  listIntegrations(): Promise<ProviderCoreIntegration[]>;
  /** Register provider-owned integration methods and OAuth implementations in the shared runtime. */
  registerIntegration(input: ProviderCoreIntegrationRegistration): Promise<void>;
  startOAuth(providerID: string, methodID: string): Promise<IntegrationSchema.Attempt>;
  oauthStatus(providerID: string, attemptID: string): Promise<IntegrationSchema.AttemptStatus>;
  completeOAuth(providerID: string, attemptID: string, code?: string): Promise<void>;
  cancelOAuth(providerID: string, attemptID: string): Promise<void>;
  /** Refresh an empty provider catalog using its active Provider Core credential. */
  discoverModels(providerID: string): Promise<ProviderCoreModel[]>;
  stream(input: ProviderCoreStreamInput): Promise<void>;
  streamProvider(input: ProviderCoreProviderStreamInput): Promise<void>;
  saveKey(providerID: string, key: string, label?: string): Promise<string>;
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
    // Populate non-/models providers before the first model snapshot. User-defined
    // provider/model entries are preserved and take precedence over catalog data.
    await loadModelsDevCatalog(input.config);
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
          ref: `${model.providerID}/${model.id}`,
          name: model.name,
          context: model.limit.context,
          output: model.limit.output,
          tools: model.capabilities.tools,
          attachment: model.capabilities.input.includes("image"),
          input: [...model.capabilities.input],
        }))
        .sort((left, right) => left.providerID.localeCompare(right.providerID) || left.id.localeCompare(right.id));
    })),
    resolveModel: async (modelRef) => {
      const slash = modelRef.indexOf("/");
      if (slash <= 0 || slash === modelRef.length - 1) throw new Error(`Invalid model reference: ${modelRef}`);
      const providerID = modelRef.slice(0, slash);
      const requested = modelRef.slice(slash + 1);
      const hash = requested.indexOf("#");
      const modelID = hash < 0 ? requested : requested.slice(0, hash);
      if (!modelID || (hash >= 0 && requested.length === hash + 1)) throw new Error(`Invalid model reference: ${modelRef}`);
      const models = await run(Effect.gen(function* () {
        return yield* Model.Service.pipe(Effect.flatMap((service) => service.available()));
      }));
      const model = models.find((entry) => entry.providerID === providerID && entry.id === modelID);
      if (!model) throw new Error(`Model is not available in Provider Core: ${modelRef}`);
      return {
        providerID,
        id: modelID,
        ref: modelRef,
        name: model.name,
        context: model.limit.context,
        output: model.limit.output,
        tools: model.capabilities.tools,
        attachment: model.capabilities.input.includes("image"),
        input: [...model.capabilities.input],
      };
    },
    hasModel: (modelRef) => {
      const slash = modelRef.indexOf("/");
      if (slash <= 0 || slash === modelRef.length - 1) return Promise.resolve(false);
      const providerID = modelRef.slice(0, slash);
      const requested = modelRef.slice(slash + 1);
      const hash = requested.indexOf("#");
      const modelID = hash < 0 ? requested : requested.slice(0, hash);
      if (!modelID || (hash >= 0 && requested.length === hash + 1)) return Promise.resolve(false);
      return run(Effect.gen(function* () {
        const models = yield* Model.Service.pipe(Effect.flatMap((service) => service.available()));
        return models.some((model) => model.providerID === providerID && model.id === modelID);
      }));
    },
    disconnect: (providerID) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      const active = yield* integrations.connection.active(IntegrationRuntime.ID.make(providerID));
      if (active?.type !== "credential") return false;
      yield* integrations.connection.remove(CredentialStore.ID.make(active.id));
      return true;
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
    registerIntegration: (registration) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      yield* integrations.register(registration);
    })).then(() => undefined),
    startOAuth: (providerID, methodID) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      return yield* integrations.oauth.connect({
        integrationID: IntegrationRuntime.ID.make(providerID),
        methodID: IntegrationRuntime.MethodID.make(methodID),
      });
    })),
    oauthStatus: (providerID, attemptID) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      return yield* integrations.oauth.status({
        integrationID: IntegrationRuntime.ID.make(providerID),
        attemptID: IntegrationSchema.AttemptID.make(attemptID),
      });
    })),
    completeOAuth: (providerID, attemptID, code) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      yield* integrations.oauth.complete({
        integrationID: IntegrationRuntime.ID.make(providerID),
        attemptID: IntegrationSchema.AttemptID.make(attemptID),
        ...(code === undefined ? {} : { code }),
      });
    })).then(() => undefined),
    cancelOAuth: (providerID, attemptID) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      yield* integrations.oauth.cancel({
        integrationID: IntegrationRuntime.ID.make(providerID),
        attemptID: IntegrationSchema.AttemptID.make(attemptID),
      });
    })).then(() => undefined),
    discoverModels: async (providerID) => {
      const key = await run(Effect.gen(function* () {
        const integrations = yield* IntegrationRuntime.Service;
        const active = yield* integrations.connection.active(IntegrationRuntime.ID.make(providerID));
        if (!active) return undefined;
        const credential = yield* integrations.connection.resolve(active);
        return credential?.type === "key" ? credential.key : undefined;
      }));
      if (!["anthropic", "ollama", "lmstudio"].includes(providerID) && !key) {
        throw new Error("No active API-key credential is available for " + providerID + ".");
      }
      await discoverConfiguredProviderModels(input.config, providerID, key ?? "");
      return run(Effect.gen(function* () {
        const models = yield* Model.Service.pipe(Effect.flatMap((service) => service.available()));
        return models
          .filter((model) => model.providerID === providerID)
          .map((model) => ({
            providerID: model.providerID,
            id: model.id,
            ref: model.providerID + "/" + model.id,
            name: model.name,
            context: model.limit.context,
            output: model.limit.output,
            tools: model.capabilities.tools,
            attachment: model.capabilities.input.includes("image"),
            input: [...model.capabilities.input],
          }))
          .sort((left, right) => left.id.localeCompare(right.id));
      }));
    },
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
      // Pass canonical Message.Input and ToolDefinition.Input wire shapes.
      // The pinned client normalizes these through Message.make/ToolDefinition.make itself.
      const messages = input.request.messages.map((message) => {
        const content = message.content.map((part) => part.type === "text"
          ? { type: "text", text: part.text }
          : { type: "media", media: part.data, mediaType: part.mediaType });
        if (message.role === "user") return { role: "user", content };
        if (message.role === "assistant") {
          return {
            role: "assistant",
            content: [
              ...content,
              ...(message.toolCalls ?? []).map((call) => ({
                type: "tool-call",
                id: call.id,
                name: call.name,
                input: call.input,
              })),
            ],
          };
        }
        const text = content.map((part) => (part as { text?: string }).text ?? "").join("\n");
        return {
          role: "tool",
          content: [{
            type: "tool-result",
            id: message.toolCallId ?? "unknown-tool-call",
            name: message.toolName ?? "unknown-tool",
            result: { type: message.isError ? "error" : "text", value: text },
          }],
        };
      });
      const tools = input.request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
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
      if (active?.type === "credential") {
        const credential = yield* integrations.connection.resolve(active);
        if (credential?.type === "key" && credential.key === key.trim()) return active.id;
      }
      const stored = yield* integrations.connection.key({
        integrationID,
        key,
        ...(label ? { label } : {}),
      });
      return stored.id;
    })),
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
