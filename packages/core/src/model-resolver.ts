/**
 * Adapted from OpenCode packages/core/src/model-resolver.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports request-local variant overlays and unavailable-variant errors.
 * Provider package loading, credentials and LanguageModel construction remain
 * separate runtime integration work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Schema, Struct } from "effect";
import { Model as ModelSchema } from "../../schema/src/model.js";
import { Provider as ProviderSchema } from "../../schema/src/provider.js";
import * as Model from "./model.js";
import * as Provider from "./provider.js";
import type { ProviderPackage } from "./provider.js";

export type CatalogError = UnsupportedPackageError | ModelInitializationError;

export class Service extends Context.Service<Service, Interface<unknown, CatalogError>>()(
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

/** Builds the catalog-to-provider-package resolver; package installation is intentionally delegated to the NPM layer. */
export const fromCatalog = (dependencies: {
  readonly available: () => Effect.Effect<readonly Model.Info[]>;
  readonly fallback: () => Effect.Effect<Model.Info | undefined>;
  readonly loadPackage?: (specifier: string) => Effect.Effect<ProviderPackage, Provider.LoadError>;
}): Interface<unknown, UnsupportedPackageError | ModelInitializationError> =>
  make<unknown, UnsupportedPackageError | ModelInitializationError>({
    available: dependencies.available,
    fallback: dependencies.fallback,
    load: (model) => {
      const specifier = packageFor(model);
      if (!specifier)
        return Effect.fail(new UnsupportedPackageError({
          providerID: model.providerID,
          modelID: model.id,
          package: model.package ?? "unknown",
        }));
      const load = dependencies.loadPackage ?? Provider.loadPackage;
      const settings = Provider.nativeSettings(
        (model.settings ?? {}) as ProviderSchema.Settings,
      );
      const packageSettings = {
        ...settings,
        ...(model.canonical === undefined ? {} : { provider: model.canonical }),
        ...(model.headers === undefined ? {} : { headers: model.headers }),
        ...(model.body === undefined ? {} : { body: model.body }),
      };
      return load(specifier).pipe(
        Effect.mapError((error) => initialization(model, "load", error)),
        Effect.flatMap((providerPackage) =>
          Effect.try({
            try: () => providerPackage.model(model.modelID ?? model.id, packageSettings),
            catch: (cause) => initialization(model, "construct", cause),
          }),
        ),
      );
    },
  });

/** Production resolver bound to the live provider-backed model catalog. */
const catalog = Layer.effect(
  Service,
  Effect.gen(function* () {
    const models = yield* Model.Service;
    return Service.of(fromCatalog({
      available: () => models.available(),
      fallback: () => models.default(),
    }));
  }),
);

export const live = Layer.provideMerge(catalog, Model.live);

export * as ModelResolver from "./model-resolver.js";
