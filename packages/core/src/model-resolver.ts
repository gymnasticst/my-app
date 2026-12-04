/**
 * Adapted from OpenCode packages/core/src/model-resolver.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports request-local variant overlays, package construction and
 * native credential projection. Full OAuth/integration discovery and media routes remain open.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Schema, Struct } from "effect";
import { Model as ModelSchema } from "../../schema/src/model.js";
import { Provider as ProviderSchema } from "../../schema/src/provider.js";
import { Credential as CredentialSchema } from "../../schema/src/credential.js";
import { Integration } from "../../schema/src/integration.js";
import * as Model from "./model.js";
import * as Provider from "./provider.js";
import * as ProviderConfig from "./provider-config.js";
import * as ConfigRuntime from "./config-runtime.js";
import type { ProviderPackage } from "./provider.js";
import * as IntegrationRuntime from "./integration-runtime.js";

export type CatalogError = UnsupportedPackageError | ModelInitializationError | IntegrationRuntime.AuthorizationError;

export interface Resolved {
  readonly model: unknown;
  readonly ref: ModelSchema.Ref;
  readonly providerID: Provider.ID;
  readonly canonical: Provider.ID;
  readonly capabilities: Model.Info["capabilities"];
  readonly cost: Model.Info["cost"];
  readonly limit: Model.Info["limit"];
}

export class Service extends Context.Service<Service, Interface<Resolved, CatalogError>>()(
  "@codeagent/ModelResolver",
) {}

export class VariantUnavailableError extends Schema.TaggedError<VariantUnavailableError>()(
  "SessionRunnerModel.VariantUnavailableError",
  {
    providerID: Provider.ID,
    modelID: Model.ID,
    variant: Model.VariantID,
  },
) {
  override get message() {
    return `Variant unavailable for ${this.providerID}/${this.modelID}: ${this.variant}`;
  }
}

/** Apply request-local variant overlays without mutating the committed model catalog. */
export interface Interface<Runtime = unknown, LoadError = never> {
  readonly resolve: (requested?: Model.Ref) => Effect.Effect<Runtime | undefined, VariantUnavailableError | LoadError>;
  readonly fallback: () => Effect.Effect<Model.Info | undefined>;
  readonly resolveModel: (model: Model.Info, variant?: Model.VariantID) => Effect.Effect<Runtime, VariantUnavailableError | LoadError>;
}

export const make = <Runtime, LoadError = never>(dependencies: {
  readonly available: () => Effect.Effect<readonly Model.Info[]>;
  readonly fallback: () => Effect.Effect<Model.Info | undefined>;
  readonly load: (model: Model.Info, variant?: Model.VariantID) => Effect.Effect<Runtime, LoadError>;
}): Interface<Runtime, LoadError> => {
  const resolveModel: Interface<Runtime, LoadError>["resolveModel"] = (model, variant) =>
    withVariant(model, variant).pipe(Effect.flatMap((resolved) => dependencies.load(resolved, variant)));

  return {
    fallback: dependencies.fallback,
    resolveModel,
    resolve: (requested) => {
      if (!requested) return Effect.succeed(undefined);
      return dependencies.available().pipe(
        Effect.flatMap((models) => {
          const model = models.find((item) => item.providerID === requested.providerID && item.id === requested.id);
          return model ? resolveModel(model, requested.variant) : Effect.succeed(undefined);
        }),
      );
    },
  };
};

export const withVariant = (
  model: Model.Info,
  variantID: Model.VariantID | undefined,
): Effect.Effect<Model.Info, VariantUnavailableError> => {
  const id = variantID === "default" ? undefined : variantID;
  const variant = model.variants.find((item) => item.id === id);
  if (!variant && id !== undefined) {
    return Effect.fail(new VariantUnavailableError({
      providerID: model.providerID,
      modelID: model.id,
      variant: id,
    }));
  }
  if (!variant) return Effect.succeed(model);

  // A variant can alter request settings but never the model's prompt-cache policy.
  const settings = variant.settings
    ? Provider.modelSettings(Struct.omit(variant.settings, ["cache"]) as ProviderSchema.Settings)
    : undefined;
  return Effect.succeed({
    ...model,
    settings: Provider.mergeOverlay(model.settings, settings) as Model.Info["settings"],
    headers: Provider.mergeHeaders(model.headers, variant.headers),
    body: Provider.mergeOverlay(model.body, variant.body),
  });
};


export class UnsupportedPackageError extends Schema.TaggedError<UnsupportedPackageError>()(
  "ModelResolver.UnsupportedPackageError",
  { providerID: Provider.ID, modelID: Model.ID, package: Schema.String },
) {
  override get message() {
    return `Unsupported package for ${this.providerID}/${this.modelID}: ${this.package}`;
  }
}

export const InitializationPhase = Schema.Literals(["load", "init", "construct"]);
export type InitializationPhase = typeof InitializationPhase.Type;

export class ModelInitializationError extends Schema.TaggedError<ModelInitializationError>()(
  "ModelResolver.ModelInitializationError",
  {
    providerID: Provider.ID,
    modelID: Model.ID,
    package: Schema.String,
    phase: InitializationPhase,
    detail: Schema.String,
  },
) {
  override get message() {
    return `Cannot initialize ${this.providerID}/${this.modelID}: ${this.detail}`;
  }
}

const initialization = (
  model: Model.Info,
  phase: InitializationPhase,
  cause: unknown,
) => new ModelInitializationError({
  providerID: model.providerID,
  modelID: model.id,
  package: model.package ?? "unknown",
  phase,
  detail: cause instanceof Error ? cause.message : String(cause),
});

export function packageFor(model: Model.Info): string | undefined {
  const npm = Provider.packageName(model.package);
  if (!npm) return undefined;
  const settings = model.settings as ProviderSchema.Settings | undefined;
  return Provider.native(npm, {
    providerID: model.providerID,
    canonical: model.canonical,
    modelID: model.id,
    shape: settings?.useCompletionUrls === true ? "completions" : undefined,
    settings,
  }) ?? npm;
}

/** Builds the catalog-to-provider-package resolver with the selected integration credential. */
export const fromCatalog = (dependencies: {
  readonly available: () => Effect.Effect<readonly Model.Info[]>;
  readonly fallback: () => Effect.Effect<Model.Info | undefined>;
  readonly provider?: (providerID: Provider.ID) => Effect.Effect<Provider.Info | undefined>;
  readonly credential?: (integrationID: Integration.ID) => Effect.Effect<CredentialSchema.Value | undefined, IntegrationRuntime.AuthorizationError>;
  readonly loadPackage?: (specifier: string) => Effect.Effect<ProviderPackage, Provider.LoadError>;
}): Interface<Resolved, CatalogError> =>
  make<Resolved, CatalogError>({
    available: dependencies.available,
    fallback: dependencies.fallback,
    load: (model, variant) => Effect.gen(function* () {
      const specifier = packageFor(model);
      if (!specifier)
        return yield* new UnsupportedPackageError({
          providerID: model.providerID,
          modelID: model.id,
          package: model.package ?? "unknown",
        });
      const provider = dependencies.provider
        ? yield* dependencies.provider(model.providerID)
        : undefined;
      const integrationID = Integration.ID.make(provider?.integrationID ?? model.providerID);
      const credential = dependencies.credential
        ? yield* dependencies.credential(integrationID)
        : undefined;
      const configured = Provider.nativeSettings(
        (model.settings ?? {}) as ProviderSchema.Settings,
      );
      const settings = credential
        ? Struct.omit(configured, ["apiKey", "accessToken", "authToken"])
        : configured;
      const packageSettings = {
        ...settings,
        ...nativeCredentialSettings(model, specifier, credential),
        ...(model.canonical === undefined ? {} : { provider: model.canonical }),
        ...(model.headers === undefined ? {} : { headers: model.headers }),
        ...(model.body === undefined ? {} : { body: model.body }),
      };
      const load = dependencies.loadPackage ?? Provider.loadPackage;
      const providerPackage = yield* load(specifier).pipe(
        Effect.mapError((error) => initialization(model, "load", error)),
      );
      const runtimeModel = yield* Effect.try({
        try: () => providerPackage.model(model.modelID ?? model.id, packageSettings),
        catch: (cause) => initialization(model, "construct", cause),
      });
      return {
        model: runtimeModel,
        ref: ModelSchema.Ref.make({
          providerID: model.providerID,
          id: model.id,
          ...(variant === undefined ? {} : { variant }),
        }),
        providerID: model.providerID,
        canonical: model.canonical ?? provider?.canonical ?? model.providerID,
        capabilities: model.capabilities,
        cost: model.cost,
        limit: model.limit,
      } satisfies Resolved;
    }),
  });

/** Project stored credentials into the native option expected by each upstream provider route. */
export function nativeCredentialSettings(
  model: Model.Info,
  specifier: string,
  credential: CredentialSchema.Value | undefined,
): Readonly<Record<string, unknown>> {
  if (!credential) return {};
  if (credential.type === "key") return { apiKey: credential.key };
  if (credential.type === "oauth") {
    if (specifier === "@opencode/ai/providers/anthropic" || specifier === "@opencode/ai/providers/anthropic-compatible")
      return { authToken: credential.access };
    if (specifier === "@opencode/ai/providers/google-vertex" || specifier.startsWith("@opencode/ai/providers/google-vertex/"))
      return { accessToken: credential.access };
    return { apiKey: credential.access };
  }
  if (specifier.startsWith("@opencode/ai/providers/amazon-bedrock")) return { auth: "sigv4" };
  if (model.providerID === Provider.ID.make("azure")) return { apiKey: "azure-cli" };
  return {};
}

/** Production resolver bound to the live provider-backed model catalog. */
export const live = (options: {
  readonly path?: string;
  readonly directory?: string;
  readonly config?: ProviderConfig.Input;
  /** Injectable only at the package boundary so the complete catalog/credential composition is testable. */
  readonly loadPackage?: (specifier: string) => Effect.Effect<ProviderPackage, Provider.LoadError>;
} = {}) => {
  const catalog = Layer.effect(
    Service,
    Effect.gen(function* () {
      const config = options.config ?? (
        options.directory === undefined
          ? {}
          : (yield* ConfigRuntime.load({ directory: options.directory })).info
      );
      yield* ProviderConfig.apply(config);
      const models = yield* Model.Service;
      const providers = yield* Provider.Service;
      const integrations = yield* IntegrationRuntime.Service;
      return Service.of(fromCatalog({
        available: () => models.available(),
        fallback: () => models.default(),
        provider: providers.get,
        credential: (integrationID) => Effect.flatMap(
          integrations.connection.active(integrationID),
          (connection) => connection
            ? integrations.connection.resolve(connection)
            : Effect.succeed(undefined),
        ),
        loadPackage: options.loadPackage,
      }));
    }),
  );

  return Layer.provideMerge(
    catalog,
    Layer.mergeAll(Model.live, IntegrationRuntime.live({ path: options.path })),
  );
};

export * as ModelResolver from "./model-resolver.js";
