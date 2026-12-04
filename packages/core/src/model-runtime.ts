/**
 * OpenCode-derived model-to-AI request boundary.
 * Resolves catalog references into provider LanguageModels before handing requests
 * to the upstream AI client; no legacy provider registry is consulted.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Schema, Stream } from "effect";
import { Model as ModelSchema } from "../../schema/src/model.js";
import * as Model from "./model.js";
import { Provider } from "../../schema/src/provider.js";
import * as AIRuntime from "./ai-runtime.js";
import * as ModelResolver from "./model-resolver.js";
import * as ProviderDomain from "./provider.js";
import type * as ProviderConfig from "./provider-config.js";

export class ModelUnavailableError extends Schema.TaggedError<ModelUnavailableError>()(
  "ModelRuntime.ModelUnavailableError",
  { providerID: Provider.ID, modelID: Model.ID },
) {
  override get message() {
    return `Model is not available: ${this.providerID}/${this.modelID}`;
  }
}

export interface Input {
  readonly model: Model.Ref;
  readonly request: Readonly<Record<string, unknown>>;
  /** Transport options such as AbortSignal are kept outside the provider request body. */
  readonly options?: unknown;
}

export interface Interface {
  readonly fallback: () => Effect.Effect<Model.Info | undefined>;
  readonly resolveCatalog: (ref?: ModelSchema.Ref) => Effect.Effect<
    ModelResolver.Resolved | undefined,
    ModelResolver.VariantUnavailableError | ModelResolver.CatalogError
  >;
  readonly resolveModel: (
    model: Model.Info,
    variant?: Model.VariantID,
   ) => Effect.Effect<ModelResolver.Resolved, ModelResolver.VariantUnavailableError | ModelResolver.CatalogError>;
  readonly resolve: (ref: ModelSchema.Ref) => Effect.Effect<
    ModelResolver.Resolved,
    ModelResolver.VariantUnavailableError | ModelResolver.CatalogError | ModelUnavailableError
  >;
  readonly stream: (input: Input) => Stream.Stream<
    unknown,
    ModelResolver.VariantUnavailableError | ModelResolver.CatalogError | ModelUnavailableError | AIRuntime.StreamError
  >;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/ModelRuntime") {}

export const make = (dependencies: {
  readonly resolver: ModelResolver.Interface<ModelResolver.Resolved, ModelResolver.CatalogError>;
  readonly ai: AIRuntime.Interface;
}): Interface => {
  const fallback: Interface["fallback"] = dependencies.resolver.fallback;
  const resolveCatalog: Interface["resolveCatalog"] = dependencies.resolver.resolve;
  const resolveModel: Interface["resolveModel"] = dependencies.resolver.resolveModel;
  const resolve: Interface["resolve"] = (ref) =>
    resolveCatalog(ref).pipe(
      Effect.flatMap((model) =>
        model === undefined
          ? Effect.fail(new ModelUnavailableError({ providerID: ref.providerID, modelID: ref.id }))
          : Effect.succeed(model),
      ),
    );

  return {
    fallback,
    resolveCatalog,
    resolveModel,
    resolve,
    stream: (input) =>
      Stream.unwrap(
        resolve(input.model).pipe(
          Effect.map((resolved) => dependencies.ai.stream({ ...input.request, model: resolved.model }, input.options)),
        ),
      ),
  };
};

const runtime = Layer.effect(
  Service,
  Effect.gen(function* () {
    const resolver = yield* ModelResolver.Service;
    const ai = yield* AIRuntime.Service;
    return Service.of(make({ resolver, ai }));
  }),
);

/** Production model runtime uses only the OpenCode-derived model/provider and AI layers. */
export const live = (options: {
  readonly path?: string;
  readonly directory?: string;
  /** Validated application config to seed provider/model and integration catalogs. */
  readonly config?: ProviderConfig.Input;
  /** Injectable package boundary for deterministic end-to-end provider tests. */
  readonly loadPackage?: (specifier: string) => Effect.Effect<ProviderDomain.ProviderPackage, ProviderDomain.LoadError>;
  /** Injectable upstream AI client for deterministic streaming tests. */
  readonly loadAI?: Effect.Effect<AIRuntime.Module, AIRuntime.LoadError>;
} = {}) => Layer.provideMerge(
  runtime,
  Layer.mergeAll(
    ModelResolver.live({ path: options.path, directory: options.directory, config: options.config, loadPackage: options.loadPackage }),
    AIRuntime.layer({ load: options.loadAI }),
  ),
);

export * as ModelRuntime from "./model-runtime.js";
