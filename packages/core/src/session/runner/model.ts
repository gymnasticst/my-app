/**
 * Adapted from OpenCode packages/core/src/session/runner/model.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Ports session/agent/default model selection and experimental model-resolution
 * hook semantics. The injected resolver owns provider runtime construction.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Schema } from "effect";
import { Model as ModelSchema } from "../../../../schema/src/model.js";
import { Provider } from "../../../../schema/src/provider.js";
import { Session } from "../../../../schema/src/session.js";
import * as AgentDomain from "../../agent.js";
import * as ModelDomain from "../../model.js";
import * as ModelResolverDomain from "../../model-resolver.js";
import * as ModelRuntimeDomain from "../../model-runtime.js";

export class ModelNotSelectedError extends Schema.TaggedError<ModelNotSelectedError>()(
  "SessionRunnerModel.ModelNotSelectedError",
  { sessionID: Session.ID },
) {
  override get message() {
    return `No model is available for session ${this.sessionID}`;
  }
}

export class ModelUnavailableError extends Schema.TaggedError<ModelUnavailableError>()(
  "SessionRunnerModel.ModelUnavailableError",
  { providerID: Provider.ID, modelID: ModelSchema.ID },
) {
  override get message() {
    if (this.providerID === "azure-cognitive-services")
      return `Model unavailable: ${this.providerID}/${this.modelID}. This provider has been deprecated; use azure/${this.modelID} instead.`;
    if (this.providerID === "google-vertex-anthropic")
      return `Model unavailable: ${this.providerID}/${this.modelID}. This provider has been deprecated; use google-vertex/${this.modelID} instead.`;
    return `Model unavailable: ${this.providerID}/${this.modelID}`;
  }
}

export type Error =
  | ModelNotSelectedError
  | ModelUnavailableError
  | ModelResolverDomain.VariantUnavailableError
  | ModelResolverDomain.CatalogError;

export interface Selected {
  readonly info: ModelSchema.Info;
  readonly variant: ModelSchema.VariantID | undefined;
}

export interface ResolveHookInput {
  readonly sessionID: Session.ID;
  readonly agent: AgentDomain.ID;
  readonly kind: string;
  readonly model: ModelSchema.Ref;
}

export interface ResolveHooks<HookError = never> {
  readonly trigger: (
    namespace: "session",
    name: "experimental.model.resolve",
    input: ResolveHookInput,
  ) => Effect.Effect<{ readonly model: ModelSchema.Ref }, HookError>;
}

export interface Interface<HookError = never> {
  readonly select: (session: Session.Info) => Effect.Effect<Selected, ModelNotSelectedError | ModelUnavailableError>;
  readonly resolve: (
    session: Session.Info,
    request: { readonly kind: string; readonly agent: AgentDomain.ID },
  ) => Effect.Effect<ModelResolverDomain.Resolved, Error | HookError>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/SessionRunnerModel") {}

export const make = <HookError = never>(dependencies: {
  readonly agents: Pick<AgentDomain.Interface, "select">;
  readonly models: Pick<ModelDomain.Interface, "available">;
  readonly resolver: ModelRuntimeDomain.Interface;
  readonly hooks: ResolveHooks<HookError>;
}): Interface<HookError> => {
  const find = (ref: ModelSchema.Ref) =>
    dependencies.models.available().pipe(
      Effect.map((models) => {
        const info = models.find((model) => model.providerID === ref.providerID && model.id === ref.id);
        return info ? { info, variant: ref.variant } satisfies Selected : undefined;
      }),
    );

  const select: Interface<HookError>["select"] = (session) =>
    Effect.gen(function* () {
      if (session.model) {
        const selected = yield* find(session.model);
        if (selected) return selected;
        return yield* new ModelUnavailableError({
          providerID: session.model.providerID,
          modelID: session.model.id,
        });
      }

      const agent = (yield* dependencies.agents.select(session.agent)).info?.model;
      const preferred = agent ? yield* find(agent) : undefined;
      if (preferred) return preferred;

      const fallback = yield* dependencies.resolver.fallback();
      if (fallback) return { info: fallback, variant: undefined };
      return yield* new ModelNotSelectedError({ sessionID: session.id });
    });

  const resolve: Interface<HookError>["resolve"] = (session, request) =>
    Effect.gen(function* () {
      const selected = yield* select(session);
      const ref = ModelSchema.Ref.make({
        providerID: selected.info.providerID,
        id: selected.info.id,
        ...(selected.variant === undefined ? {} : { variant: selected.variant }),
      });
      const model = (yield* dependencies.hooks.trigger("session", "experimental.model.resolve", {
        sessionID: session.id,
        agent: request.agent,
        kind: request.kind,
        model: ref,
      })).model;

      if (
        model.providerID === ref.providerID &&
        model.id === ref.id &&
        model.variant === ref.variant
      )
        return yield* dependencies.resolver.resolveModel(selected.info, selected.variant);

      // Same provider only: hidden models may be resolved, but credentials and hooks stay with the selected provider.
      const resolved = model.providerID === ref.providerID
        ? yield* dependencies.resolver.resolveCatalog(model)
        : undefined;
      if (resolved) return resolved;
      return yield* new ModelUnavailableError({ providerID: model.providerID, modelID: model.id });
    });

  return { select, resolve };
};

/** Composes session model selection with the live agent, catalog and provider resolver services. */
export const layer = (hooks: ResolveHooks) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const agents = yield* AgentDomain.Service;
      const models = yield* ModelDomain.Service;
      const resolver = yield* ModelRuntimeDomain.Service;
      return Service.of(make({ agents, models, resolver, hooks }));
    }),
  );

/**
 * Production composition for session model selection and the provider runtime.
 * Provider config, credential storage and package loading are passed to the same
 * ModelRuntime used to resolve the selected session model; no legacy registry is involved.
 */
export const live = (
  hooks: ResolveHooks,
  options: Parameters<typeof ModelRuntimeDomain.live>[0] = {},
) =>
  Layer.provideMerge(
    layer(hooks),
    Layer.merge(AgentDomain.live, ModelRuntimeDomain.live(options)),
  );
