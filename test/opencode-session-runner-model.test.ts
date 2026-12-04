import assert from "node:assert/strict";
import test from "node:test";
import { Cause, Effect, Layer, Schema, Stream } from "effect";
import { Agent as AgentSchema } from "../packages/schema/src/agent.js";
import { Model as ModelSchema } from "../packages/schema/src/model.js";
import { Provider as ProviderSchema } from "../packages/schema/src/provider.js";
import { Session } from "../packages/schema/src/session.js";
import { Integration } from "../packages/schema/src/integration.js";
import * as IntegrationRuntime from "../packages/core/src/integration-runtime.js";
import * as Agent from "../packages/core/src/agent.js";
import * as Model from "../packages/core/src/model.js";
import * as SessionRunnerModel from "../packages/core/src/session/runner/model.js";
import * as ModelRuntime from "../packages/core/src/model-runtime.js";
import * as ModelResolver from "../packages/core/src/model-resolver.js";

const agentID = Agent.ID.make("build");

const resolvedModel = (info: Model.Info, model: unknown, variant?: Model.VariantID) => ({
  model,
  ref: ModelSchema.Ref.make({
    providerID: info.providerID,
    id: info.id,
    ...(variant === undefined ? {} : { variant }),
  }),
  providerID: info.providerID,
  canonical: info.canonical ?? info.providerID,
  capabilities: info.capabilities,
  cost: info.cost,
  limit: info.limit,
});


function session(id: string, options: { agent?: Agent.ID; model?: ModelSchema.Ref } = {}): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make(id),
    projectID: "global",
    ...(options.agent ? { agent: options.agent } : {}),
    ...(options.model ? { model: options.model } : {}),
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: Date.now(), updated: Date.now() },
    location: { directory: "/tmp/codeagent-session-runner-model" },
    title: "Runner model fixture",
  });
}

function dependencies(input: {
  readonly agent?: AgentSchema.Info;
  readonly models?: readonly Model.Info[];
  readonly fallback?: Model.Info;
  readonly hook?: (model: ModelSchema.Ref) => ModelSchema.Ref;
  readonly resolve?: (ref: ModelSchema.Ref) => { readonly source: "override"; readonly id: Model.ID } | undefined;
}) {
  return {
    agents: {
      select: (id?: Agent.ID) => Effect.succeed({ id: id ?? agentID, info: input.agent }),
    } as Pick<Agent.Interface, "select">,
    models: {
      available: () => Effect.succeed((input.models ?? []).filter((model) => model.enabled)),
    } as Pick<Model.Interface, "available">,
    resolver: {
      fallback: () => Effect.succeed(input.fallback),
      resolveModel: (model: Model.Info, variant?: Model.VariantID) =>
        Effect.succeed(resolvedModel(model, { source: "selected" as const, id: model.id, variant }, variant)),
      resolveCatalog: (ref?: ModelSchema.Ref) => {
        if (!ref) return Effect.succeed(undefined);
        const runtimeModel = input.resolve?.(ref);
        if (!runtimeModel) return Effect.succeed(undefined);
        return Effect.succeed(resolvedModel(
          ModelSchema.Info.default(ref.providerID, ref.id),
          runtimeModel,
          ref.variant,
        ));
      },
      resolve: (ref: ModelSchema.Ref) => {
        if (!ref) return Effect.succeed(undefined);
        const runtimeModel = input.resolve?.(ref);
        if (!runtimeModel) return Effect.succeed(undefined);
        return Effect.succeed(resolvedModel(
          ModelSchema.Info.default(ref.providerID, ref.id),
          runtimeModel,
          ref.variant,
        ));
      },
      stream: () => Stream.empty,
    },
    hooks: {
      trigger: (
        _namespace: "session",
        _name: "experimental.model.resolve",
        hookInput: { readonly model: ModelSchema.Ref },
      ) => Effect.succeed({ model: input.hook?.(hookInput.model) ?? hookInput.model }),
    },
  };
}

test("explicit session model wins and preserves its selected variant", async () => {
  const sessionProvider = ProviderSchema.ID.make("openai");
  const agentProvider = ProviderSchema.ID.make("anthropic");
  const sessionModel = ModelSchema.Ref.make({
    providerID: sessionProvider,
    id: Model.ID.make("session-model"),
    variant: Model.VariantID.make("fast"),
  });
  const model = ModelSchema.Info.default(sessionProvider, sessionModel.id);
  const preferred = ModelSchema.Info.default(agentProvider, Model.ID.make("agent-model"));
  const agent = { ...AgentSchema.Info.default(agentID), model: { providerID: preferred.providerID, id: preferred.id } };
  const selector = SessionRunnerModel.make(dependencies({ agent, models: [model, preferred], fallback: preferred }));

  const selected = await Effect.runPromise(selector.select(session("ses_model_explicit", { agent: agentID, model: sessionModel })));
  assert.equal(selected.info.id, model.id);
  assert.equal(selected.variant, Model.VariantID.make("fast"));
});

test("an unavailable explicit session model fails instead of silently falling back", async () => {
  const missing = ModelSchema.Ref.make({
    providerID: ProviderSchema.ID.make("openai"),
    id: Model.ID.make("missing-model"),
  });
  const fallback = ModelSchema.Info.default(missing.providerID, Model.ID.make("fallback-model"));
  const selector = SessionRunnerModel.make(dependencies({ fallback }));

  const result = await Effect.runPromise(Effect.exit(selector.select(session("ses_model_missing", { model: missing }))));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelUnavailableError);
});

test("agent preferred model wins when the session has no explicit model", async () => {
  const preferred = ModelSchema.Info.default(ProviderSchema.ID.make("anthropic"), Model.ID.make("agent-preferred"));
  const fallback = ModelSchema.Info.default(ProviderSchema.ID.make("openai"), Model.ID.make("configured-default"));
  const agent = { ...AgentSchema.Info.default(agentID), model: { providerID: preferred.providerID, id: preferred.id } };
  const selector = SessionRunnerModel.make(dependencies({ agent, models: [preferred, fallback], fallback }));

  const selected = await Effect.runPromise(selector.select(session("ses_model_agent", { agent: agentID })));
  assert.equal(selected.info.id, preferred.id);
  assert.equal(selected.variant, undefined);
});

test("configured default is used when the selected agent has no available preference", async () => {
  const fallback = ModelSchema.Info.default(ProviderSchema.ID.make("openai"), Model.ID.make("configured-default"));
  const selector = SessionRunnerModel.make(dependencies({ fallback }));

  const selected = await Effect.runPromise(selector.select(session("ses_model_fallback", { agent: agentID })));
  assert.equal(selected.info.id, fallback.id);
  assert.equal(selected.variant, undefined);
});

test("model selection fails explicitly when no session, agent or configured model exists", async () => {
  const selector = SessionRunnerModel.make(dependencies({}));
  const result = await Effect.runPromise(Effect.exit(selector.select(session("ses_model_none"))));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelNotSelectedError);
});

test("disabled explicit models are unavailable even when present in the provider catalog", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const disabled = {
    ...ModelSchema.Info.default(providerID, Model.ID.make("disabled-model")),
    enabled: false,
  };
  const fallback = ModelSchema.Info.default(providerID, Model.ID.make("fallback-model"));
  const selector = SessionRunnerModel.make(dependencies({ models: [disabled, fallback], fallback }));
  const ref = ModelSchema.Ref.make({ providerID, id: disabled.id });

  const result = await Effect.runPromise(Effect.exit(selector.select(session("ses_model_disabled", { model: ref }))));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelUnavailableError);
});

test("model resolve hook uses the selected provider runtime when the reference is unchanged", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const model = ModelSchema.Info.default(providerID, Model.ID.make("gpt-4o"));
  const ref = ModelSchema.Ref.make({ providerID, id: model.id, variant: Model.VariantID.make("fast") });
  const selector = SessionRunnerModel.make(dependencies({ models: [model] }));

  const resolved = await Effect.runPromise(selector.resolve(
    session("ses_model_resolve_same", { model: ref }),
    { kind: "prompt", agent: agentID },
  ));
  assert.deepEqual(resolved.model, { source: "selected", id: model.id, variant: ref.variant });
});

test("model resolve hook may select a hidden model from the same provider", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const selected = ModelSchema.Info.default(providerID, Model.ID.make("visible-model"));
  const hidden = ModelSchema.Ref.make({ providerID, id: Model.ID.make("hidden-model") });
  const selector = SessionRunnerModel.make(dependencies({
    models: [selected],
    fallback: selected,
    hook: () => hidden,
    resolve: (ref) => ({ source: "override", id: ref.id }),
  }));

  const resolved = await Effect.runPromise(selector.resolve(
    session("ses_model_resolve_hidden"),
    { kind: "prompt", agent: agentID },
  ));
  assert.deepEqual(resolved.model, { source: "override", id: hidden.id });
});

test("model resolve hook cannot switch providers or borrow their credentials", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const otherProvider = ProviderSchema.ID.make("anthropic");
  const selected = ModelSchema.Info.default(providerID, Model.ID.make("visible-model"));
  const crossProvider = ModelSchema.Ref.make({ providerID: otherProvider, id: Model.ID.make("secret-model") });
  let resolverCalls = 0;
  const selector = SessionRunnerModel.make(dependencies({
    models: [selected],
    fallback: selected,
    hook: () => crossProvider,
    resolve: (ref) => {
      resolverCalls += 1;
      return { source: "override", id: ref.id };
    },
  }));

  const result = await Effect.runPromise(Effect.exit(selector.resolve(
    session("ses_model_resolve_cross_provider"),
    { kind: "prompt", agent: agentID },
  )));
  assert.equal(result._tag, "Failure");
  assert.equal(resolverCalls, 0);
  if (result._tag === "Failure") {
    assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelUnavailableError);
  }
});

test("session model selector composes with the provider runtime service", async () => {
  const hooks: SessionRunnerModel.ResolveHooks = {
    trigger: (_namespace, _name, input) => Effect.succeed({ model: input.model }),
  };
  const resolver: ModelRuntime.Interface = {
    fallback: () => Effect.succeed(undefined),
    resolveCatalog: () => Effect.succeed(undefined),
    resolveModel: () => Effect.die("must not resolve without a selected model"),
    resolve: () => Effect.die("must not resolve without a selected model"),
    stream: () => Stream.empty,
  };
  const services = Layer.merge(
    Layer.merge(Agent.live, Model.live),
    Layer.succeed(ModelRuntime.Service, resolver),
  );
  const result = await Effect.runPromise(
    Effect.scoped(Effect.gen(function* () {
      const selector = yield* SessionRunnerModel.Service;
      return yield* Effect.exit(selector.select(session("ses_model_live")));
    })).pipe(Effect.provide(Layer.provideMerge(SessionRunnerModel.layer(hooks), services))),
  );
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelNotSelectedError);
  }
});

test("session model selection resolves the selected provider package into its runtime model", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const modelID = Model.ID.make("session-runtime-model");
  const model = {
    ...ModelSchema.Info.default(providerID, modelID),
    canonical: providerID,
    modelID: Model.ID.make("provider-api-model"),
    package: "aisdk:@ai-sdk/openai",
  };
  const resolver = ModelResolver.fromCatalog({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    loadPackage: (specifier) => {
      assert.equal(specifier, "@opencode/ai/providers/openai");
      return Effect.succeed({
        model: (id: string, settings?: Readonly<Record<string, unknown>>) => ({
          provider: "openai",
          modelId: id,
          settings,
        }),
      });
    },
  });
  const runtime = ModelRuntime.make({
    resolver,
    ai: { stream: () => Stream.empty },
  });
  const selector = SessionRunnerModel.make({
    agents: {
      select: (id?: Agent.ID) => Effect.succeed({ id: id ?? agentID, info: AgentSchema.Info.default(agentID) }),
    },
    models: { available: () => Effect.succeed([model]) },
    resolver: runtime,
    hooks: {
      trigger: (_namespace, _name, input) => Effect.succeed({ model: input.model }),
    },
  });

  const resolved = await Effect.runPromise(selector.resolve(
    session("ses_model_provider_runtime", {
      model: ModelSchema.Ref.make({ providerID, id: modelID }),
    }),
    { kind: "prompt", agent: agentID },
  ));
  assert.deepEqual(resolved.model, {
    provider: "openai",
    modelId: "provider-api-model",
    settings: { provider: "openai" },
  });
  assert.deepEqual(resolved.ref, { providerID, id: modelID });
});

test("production session model composition resolves a configured custom provider with its active credential", async () => {
  const providerID = ProviderSchema.ID.make("custom-openai");
  const modelID = Model.ID.make("chat-model");
  const ref = ModelSchema.Ref.make({ providerID, id: modelID });
  let providerSettings: Readonly<Record<string, unknown>> | undefined;
  let aiRequest: unknown;
  const hooks: SessionRunnerModel.ResolveHooks = {
    trigger: (_namespace, _name, input) => Effect.succeed({ model: input.model }),
  };
  const config = {
    providers: {
      "custom-openai": {
        name: "Custom OpenAI",
        package: "aisdk:@ai-sdk/openai",
        models: {
          "chat-model": {
            name: "Chat Model",
            settings: {
              baseURL: "https://gateway.example.test/v1",
              apiKey: "stale-config-key",
            },
          },
        },
      },
    },
    model: { providerID, model: modelID },
  };

  const resolved = await Effect.runPromise(
    Effect.scoped(Effect.gen(function* () {
      const selector = yield* SessionRunnerModel.Service;
      const modelRuntime = yield* ModelRuntime.Service;
      const integrations = yield* IntegrationRuntime.Service;
      yield* integrations.connection.key({
        integrationID: Integration.ID.make("custom-openai"),
        key: "active-session-runtime-key",
      });
      const selected = yield* selector.resolve(
        session("ses_model_custom_provider_live", { model: ref }),
        { kind: "prompt", agent: agentID },
      );
      const events = yield* Stream.runCollect(modelRuntime.stream({
        model: ref,
        request: { prompt: "exercise the production provider stream" },
      }));
      return { selected, events: Array.from(events) };
    })).pipe(Effect.provide(SessionRunnerModel.live(hooks, {
      path: ":memory:",
      config,
      loadPackage: () => Effect.succeed({
        model: (id: string, settings?: Readonly<Record<string, unknown>>) => {
          providerSettings = settings;
          return { provider: "openai-compatible", modelId: id };
        },
      }),
      loadAI: Effect.succeed({
        make: () => ({
          stream: (request: unknown) => {
            aiRequest = request;
            return (async function* () {
              yield { type: "text-delta", text: "provider stream reached" };
            })();
          },
        }),
      }),
    }))),
  );

  assert.deepEqual(resolved.selected.model, { provider: "openai-compatible", modelId: "chat-model" });
  assert.deepEqual(providerSettings, {
    baseURL: "https://gateway.example.test/v1",
    apiKey: "active-session-runtime-key",
  });
  assert.deepEqual(resolved.events, [{ type: "text-delta", text: "provider stream reached" }]);
  assert.deepEqual(aiRequest, {
    prompt: "exercise the production provider stream",
    model: { provider: "openai-compatible", modelId: "chat-model" },
  });
});
