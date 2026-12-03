import assert from "node:assert/strict";
import test from "node:test";
import { Cause, Effect } from "effect";
import { Model as ModelSchema } from "../packages/schema/src/model.js";
import { Provider as ProviderSchema } from "../packages/schema/src/provider.js";
import { Credential as CredentialSchema } from "../packages/schema/src/credential.js";
import { IntegrationMethodID } from "../packages/schema/src/integration-id.js";
import { Integration } from "../packages/schema/src/integration.js";
import * as IntegrationRuntime from "../packages/core/src/integration-runtime.js";
import * as Model from "../packages/core/src/model.js";
import * as ModelResolver from "../packages/core/src/model-resolver.js";
import * as Provider from "../packages/core/src/provider.js";

test("model variants merge request overlays without changing prompt-cache policy", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const modelID = Model.ID.make("gpt-4o");
  const variantID = Model.VariantID.make("fast");
  const base = {
    ...ModelSchema.Info.default(providerID, modelID),
    settings: {
      cache: { ttl: "5m" },
      reasoningEffort: "low",
      nested: { base: true, shared: "base" },
    },
    headers: { Authorization: "base-token", "x-base": "base" },
    body: { nested: { base: true, shared: "base" } },
    variants: [{
      id: variantID,
      settings: {
        cache: { ttl: "1h" },
        reasoningEffort: "high",
        nested: { variant: true, shared: "variant" },
      },
      headers: { authorization: "variant-token", "x-variant": "variant" },
      body: { nested: { variant: true, shared: "variant" } },
    }],
  } as Model.Info;

  const resolved = await Effect.runPromise(ModelResolver.withVariant(base, variantID));
  assert.deepEqual(resolved.settings, {
    cache: { ttl: "5m" },
    reasoningEffort: "high",
    nested: { base: true, shared: "variant", variant: true },
  });
  assert.deepEqual(resolved.headers, {
    authorization: "variant-token",
    "x-base": "base",
    "x-variant": "variant",
  });
  assert.deepEqual(resolved.body, {
    nested: { base: true, shared: "variant", variant: true },
  });
  assert.deepEqual(base.settings, {
    cache: { ttl: "5m" },
    reasoningEffort: "low",
    nested: { base: true, shared: "base" },
  });
});

test("unknown model variants fail with a typed unavailable-variant error", async () => {
  const providerID = ProviderSchema.ID.make("anthropic");
  const model = ModelSchema.Info.default(providerID, Model.ID.make("claude-sonnet"));
  const result = await Effect.runPromise(Effect.exit(
    ModelResolver.withVariant(model, Model.VariantID.make("missing")),
  ));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    assert.ok(Cause.squash(result.cause) instanceof ModelResolver.VariantUnavailableError);
  }
});

test("the default variant leaves the catalog model unchanged", async () => {
  const providerID = ProviderSchema.ID.make("google");
  const model = ModelSchema.Info.default(providerID, Model.ID.make("gemini-flash"));
  const resolved = await Effect.runPromise(ModelResolver.withVariant(model, Model.VariantID.make("default")));
  assert.equal(resolved, model);
});

test("model resolver resolves an available catalog reference after applying its variant", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const modelID = Model.ID.make("gpt-4o");
  const variantID = Model.VariantID.make("high");
  const model = {
    ...ModelSchema.Info.default(providerID, modelID),
    settings: { reasoningEffort: "low" },
    variants: [{ id: variantID, settings: { reasoningEffort: "high" } }],
  } as Model.Info;
  const resolver = ModelResolver.make({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    load: (resolved, variant) => Effect.succeed({
      id: resolved.id,
      variant,
      settings: resolved.settings,
    }),
  });

  const resolved = await Effect.runPromise(resolver.resolve(
    ModelSchema.Ref.make({ providerID, id: modelID, variant: variantID }),
  ));
  assert.deepEqual(resolved, {
    id: modelID,
    variant: variantID,
    settings: { reasoningEffort: "high" },
  });
  assert.equal(await Effect.runPromise(resolver.fallback()), model);
});

test("model resolver returns undefined for references outside the available catalog", async () => {
  let loads = 0;
  const resolver = ModelResolver.make({
    available: () => Effect.succeed([]),
    fallback: () => Effect.succeed(undefined),
    load: () => Effect.sync(() => {
      loads += 1;
      return "unexpected";
    }),
  });

  const result = await Effect.runPromise(resolver.resolve(
    ModelSchema.Ref.make({
      providerID: ProviderSchema.ID.make("openai"),
      id: Model.ID.make("unavailable"),
    }),
  ));
  assert.equal(result, undefined);
  assert.equal(loads, 0);
});

test("catalog resolver loads the mapped native provider package and creates a model", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const modelID = Model.ID.make("gpt-4o");
  const model = {
    ...ModelSchema.Info.default(providerID, modelID),
    package: "aisdk:@ai-sdk/openai",
  };
  let loadedPackage: string | undefined;
  const resolver = ModelResolver.fromCatalog({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    loadPackage: (specifier) => {
      loadedPackage = specifier;
      return Effect.succeed({
        model: (id: string, settings?: Readonly<Record<string, unknown>>) => ({ id, settings, specifier }),
      });
    },
  });

  const resolved = await Effect.runPromise(resolver.resolve(
    ModelSchema.Ref.make({ providerID, id: modelID }),
  ));
  assert.equal(loadedPackage, "@opencode/ai/providers/openai");
  assert.deepEqual(resolved, {
    model: {
      id: modelID,
      settings: {},
      specifier: "@opencode/ai/providers/openai",
    },
    ref: { providerID, id: modelID },
    providerID,
    canonical: providerID,
    capabilities: model.capabilities,
    cost: model.cost,
    limit: model.limit,
  });
});

test("catalog resolver passes canonical identity and merged request options to provider packages", async () => {
  const providerID = ProviderSchema.ID.make("custom-openai");
  const modelID = Model.ID.make("catalog-model");
  const model = {
    ...ModelSchema.Info.default(providerID, modelID),
    modelID: Model.ID.make("api-model"),
    canonical: ProviderSchema.ID.make("openai"),
    package: "aisdk:@ai-sdk/openai",
    settings: {
      apiKey: "test-key",
      baseURL: "https://api.example.test/v1",
      timeout: 12_000,
      reasoningEffort: "high",
      cache: { ttl: "5m" },
    },
    headers: { "x-model": "model-header" },
    body: { stream_options: { include_usage: true } },
  } as Model.Info;
  let received: { id: string; settings?: Readonly<Record<string, unknown>> } | undefined;
  const resolver = ModelResolver.fromCatalog({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    loadPackage: () => Effect.succeed({
      model: (id: string, settings?: Readonly<Record<string, unknown>>) => {
        received = { id, settings };
        return { id, settings };
      },
    }),
  });

  await Effect.runPromise(resolver.resolve(ModelSchema.Ref.make({ providerID, id: modelID })));
  assert.equal(received?.id, "api-model");
  assert.deepEqual(received?.settings, {
    apiKey: "test-key",
    baseURL: "https://api.example.test/v1",
    reasoningEffort: "high",
    provider: "openai",
    headers: { "x-model": "model-header" },
    body: { stream_options: { include_usage: true } },
  });
});


test("catalog resolver injects the active saved key without retaining stale configured secrets", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const modelID = Model.ID.make("gpt-4o");
  const model = {
    ...ModelSchema.Info.default(providerID, modelID),
    package: "aisdk:@ai-sdk/openai",
    settings: {
      apiKey: "stale-configured-key",
      baseURL: "https://gateway.example.test/v1",
    },
  };
  let received: Readonly<Record<string, unknown>> | undefined;
  let credentialLookup: string | undefined;
  const resolver = ModelResolver.fromCatalog({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    credential: (integrationID) => {
      credentialLookup = integrationID;
      return Effect.succeed(CredentialSchema.Key.make({ type: "key", key: "active-saved-key" }));
    },
    loadPackage: () => Effect.succeed({
      model: (_id: string, settings?: Readonly<Record<string, unknown>>) => {
        received = settings;
        return { settings };
      },
    }),
  });

  await Effect.runPromise(resolver.resolve(ModelSchema.Ref.make({ providerID, id: modelID })));
  assert.equal(credentialLookup, providerID);
  assert.deepEqual(received, {
    apiKey: "active-saved-key",
    baseURL: "https://gateway.example.test/v1",
  });
  assert.equal(JSON.stringify(model.settings).includes("active-saved-key"), false);
});

test("native credential projection uses the provider-specific OAuth option", () => {
  const anthropic = ModelSchema.Info.default(
    ProviderSchema.ID.make("anthropic"),
    Model.ID.make("claude-sonnet"),
  );
  const googleVertex = ModelSchema.Info.default(
    ProviderSchema.ID.make("google-vertex"),
    Model.ID.make("gemini-pro"),
  );
  const oauth = CredentialSchema.OAuth.make({
    type: "oauth",
    methodID: IntegrationMethodID.make("oauth"),
    refresh: "refresh-secret",
    access: "access-secret",
    expires: 0,
  });

  assert.deepEqual(
    ModelResolver.nativeCredentialSettings(anthropic, "@opencode/ai/providers/anthropic", oauth),
    { authToken: "access-secret" },
  );
  assert.deepEqual(
    ModelResolver.nativeCredentialSettings(googleVertex, "@opencode/ai/providers/google-vertex", oauth),
    { accessToken: "access-secret" },
  );
});

test("catalog resolver rejects models without a provider package", async () => {
  const providerID = ProviderSchema.ID.make("custom");
  const model = ModelSchema.Info.default(providerID, Model.ID.make("custom-model"));
  const resolver = ModelResolver.fromCatalog({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    loadPackage: () => Effect.die("must not load without a package"),
  });

  const result = await Effect.runPromise(Effect.exit(resolver.resolve(
    ModelSchema.Ref.make({ providerID, id: model.id }),
  )));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    assert.ok(Cause.squash(result.cause) instanceof ModelResolver.UnsupportedPackageError);
  }
});

test("catalog resolver wraps provider package load failures with initialization phase", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const model = {
    ...ModelSchema.Info.default(providerID, Model.ID.make("load-failure")),
    package: "aisdk:@ai-sdk/openai",
  };
  const resolver = ModelResolver.fromCatalog({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    loadPackage: () => Effect.fail(new Provider.LoadError({ package: "@opencode/ai/providers/openai", reason: "registry unavailable" })),
  });
  const result = await Effect.runPromise(Effect.exit(resolver.resolve(
    ModelSchema.Ref.make({ providerID, id: model.id }),
  )));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    const error = Cause.squash(result.cause);
    assert.ok(error instanceof ModelResolver.ModelInitializationError);
    assert.equal((error as ModelResolver.ModelInitializationError).phase, "load");
  }
});

test("catalog resolver wraps provider factory throws as construction failures", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const model = {
    ...ModelSchema.Info.default(providerID, Model.ID.make("construct-failure")),
    package: "aisdk:@ai-sdk/openai",
  };
  const resolver = ModelResolver.fromCatalog({
    available: () => Effect.succeed([model]),
    fallback: () => Effect.succeed(model),
    loadPackage: () => Effect.succeed({
      model: () => {
        throw new Error("invalid endpoint configuration");
      },
    }),
  });
  const result = await Effect.runPromise(Effect.exit(resolver.resolve(
    ModelSchema.Ref.make({ providerID, id: model.id }),
  )));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    const error = Cause.squash(result.cause);
    assert.ok(error instanceof ModelResolver.ModelInitializationError);
    assert.equal((error as ModelResolver.ModelInitializationError).phase, "construct");
    assert.match((error as Error).message, /invalid endpoint configuration/);
  }
});

test("packageFor chooses provider-specific protocol routes", () => {
  const providerID = ProviderSchema.ID.make("azure");
  const model = {
    ...ModelSchema.Info.default(providerID, Model.ID.make("gpt-4o")),
    package: "aisdk:@ai-sdk/azure",
    settings: { useCompletionUrls: true },
  };
  assert.equal(ModelResolver.packageFor(model), "@opencode/ai/providers/azure/chat");
});

test("live model resolver is composed with the provider-backed model catalog", async () => {
  const result = await Effect.runPromise(
    Effect.scoped(Effect.gen(function* () {
      const resolver = yield* ModelResolver.Service;
      assert.equal(yield* resolver.fallback(), undefined);
      return yield* resolver.resolve(undefined);
    })).pipe(Effect.provide(ModelResolver.live())),
  );
  assert.equal(result, undefined);
});



test("live model resolver composes provider catalog, active integration credentials and provider construction", async () => {
  const providerID = ProviderSchema.ID.make("custom-openai");
  const integrationID = Integration.ID.make("custom-openai");
  const modelID = Model.ID.make("chat-model");
  const model = {
    ...ModelSchema.Info.default(providerID, modelID),
    package: "aisdk:@ai-sdk/openai",
    settings: { baseURL: "https://gateway.example.test/v1", apiKey: "stale-config-key" },
  };
  let received: { modelID: string; settings?: Readonly<Record<string, unknown>> } | undefined;

  const result = await Effect.runPromise(
    Effect.scoped(Effect.gen(function* () {
      const providers = yield* Provider.Service;
      const integrations = yield* IntegrationRuntime.Service;
      const resolver = yield* ModelResolver.Service;

      yield* providers.transform((editor) => editor.add({
        info: {
          ...ProviderSchema.Info.empty(providerID),
          integrationID,
          package: "aisdk:@ai-sdk/openai",
        },
        models: [model],
      }));
      yield* integrations.register({
        id: integrationID,
        name: "Custom OpenAI",
        methods: [{ type: "key" }],
      });
      yield* integrations.connection.key({ integrationID, key: "active-integration-key" });

      return yield* resolver.resolve(ModelSchema.Ref.make({ providerID, id: modelID }));
    })).pipe(Effect.provide(ModelResolver.live({
      path: ":memory:",
      loadPackage: () => Effect.succeed({
        model: (id: string, settings?: Readonly<Record<string, unknown>>) => {
          received = { modelID: id, settings };
          return { id, settings };
        },
      }),
    }))),
  );

  assert.equal(result?.providerID, providerID);
  assert.deepEqual(received, {
    modelID,
    settings: {
      baseURL: "https://gateway.example.test/v1",
      apiKey: "active-integration-key",
    },
  });
  assert.equal(JSON.stringify(model.settings).includes("active-integration-key"), false);
});
