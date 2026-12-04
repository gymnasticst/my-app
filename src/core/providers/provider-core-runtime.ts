import { Effect, ManagedRuntime, Stream } from "effect";
import type { Config } from "../config/schema.js";
import * as Model from "../../../packages/core/src/model.js";
import * as IntegrationRuntime from "../../../packages/core/src/integration-runtime.js";
import * as CredentialStore from "../../../packages/core/src/credential-store.js";
import * as ModelRuntime from "../../../packages/core/src/model-runtime.js";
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
  const managed = ManagedRuntime.make(ModelRuntime.live({
    directory: input.directory,
    config: toProviderCoreConfig(input.config, input.model ?? input.config.model),
  }));

  // The managed layer below provides every service required by ModelRuntime.live.
  // Effect's environment parameter is wider on intermediate service compositions,
  // so keep this boundary generic while the concrete layer remains the runtime owner.
  const run = <A, E>(effect: Effect.Effect<A, E, any>) => managed.runPromise(effect);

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
    saveKey: (providerID, key, label) => run(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      yield* integrations.connection.key({
        integrationID: IntegrationRuntime.ID.make(providerID),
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
    close: () => managed.dispose(),
  };
}
