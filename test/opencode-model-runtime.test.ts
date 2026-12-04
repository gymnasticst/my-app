import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Stream } from "effect";
import { Model as ModelSchema } from "../packages/schema/src/model.js";
import { Provider } from "../packages/schema/src/provider.js";
import { Integration } from "../packages/schema/src/integration.js";
import * as IntegrationRuntime from "../packages/core/src/integration-runtime.js";
import * as Model from "../packages/core/src/model.js";
import * as ModelRuntime from "../packages/core/src/model-runtime.js";

test("model runtime resolves the provider model and attaches it to the upstream AI request", async () => {
  const providerID = Provider.ID.make("openai");
  const modelID = ModelSchema.ID.make("gpt-4o");
  const ref = ModelSchema.Ref.make({ providerID, id: modelID });
  const languageModel = { provider: "openai", modelId: "gpt-4o", route: { endpoint: { baseURL: "https://example.test" } } };
  const info = ModelSchema.Info.default(providerID, modelID);
  const resolved = { model: languageModel, ref, providerID, canonical: providerID, capabilities: info.capabilities, cost: info.cost, limit: info.limit };
  let request: unknown;
  const runtime = ModelRuntime.make({
    resolver: {
      resolve: () => Effect.succeed(resolved),
      resolveModel: () => Effect.succeed(resolved),
      fallback: () => Effect.succeed(undefined),
    },
    ai: {
      stream: (input) => {
        request = input;
        return Stream.fromIterable([{ type: "text-delta", text: "connected" }]);
      },
    },
  });

  const events = await Effect.runPromise(Stream.runCollect(runtime.stream({
    model: ref,
    request: { messages: [{ role: "user", content: "hello" }], temperature: 0.2 },
  })));
  assert.deepEqual(Array.from(events), [{ type: "text-delta", text: "connected" }]);
  assert.deepEqual(request, {
    model: languageModel,
    messages: [{ role: "user", content: "hello" }],
    temperature: 0.2,
  });
});

test("model runtime fails before contacting AI when the model is absent", async () => {
  const providerID = Provider.ID.make("openai");
  const modelID = ModelSchema.ID.make("missing");
  const ref = ModelSchema.Ref.make({ providerID, id: modelID });
  let contacted = false;
  const runtime = ModelRuntime.make({
    resolver: {
      resolve: () => Effect.succeed(undefined),
      resolveModel: () => Effect.die("must not resolve missing model"),
      fallback: () => Effect.succeed(undefined),
    },
    ai: {
      stream: () => {
        contacted = true;
        return Stream.empty;
      },
    },
  });

  const result = await Effect.runPromise(Effect.exit(Stream.runCollect(runtime.stream({
    model: ref,
    request: { messages: [] },
  }))));
  assert.equal(result._tag, "Failure");
  assert.equal(contacted, false);
  if (result._tag === "Failure") {
    const failure = result.cause.reasons.find((reason) => reason._tag === "Fail");
    assert.ok(failure);
    if (failure?._tag === "Fail") assert.ok(failure.error instanceof ModelRuntime.ModelUnavailableError);
  }
});


test("live model runtime streams through the provider catalog and active SQLite credential", async () => {
  const providerID = Provider.ID.make("custom-openai");
  const integrationID = Integration.ID.make("custom-openai");
  const modelID = Model.ID.make("chat-model");
  const ref = ModelSchema.Ref.make({ providerID, id: modelID });
  const config = {
    providers: {
      "custom-openai": {
        name: "Custom OpenAI",
        package: "aisdk:@ai-sdk/openai",
        models: {
          "chat-model": {
            name: "Chat Model",
            settings: { baseURL: "https://gateway.example.test/v1", apiKey: "stale-config-key" },
          },
        },
      },
    },
    model: { providerID, model: modelID },
  };
  const languageModel = { provider: "openai-compatible", modelId: "chat-model" };
  let providerOptions: Readonly<Record<string, unknown>> | undefined;
  let aiRequest: unknown;

  const events = await Effect.runPromise(
    Effect.scoped(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      const runtime = yield* ModelRuntime.Service;

      const fallback = yield* runtime.fallback();
      assert.equal(fallback?.providerID, providerID);
      assert.equal(fallback?.id, modelID);
      yield* integrations.connection.key({ integrationID, key: "active-runtime-key" });

      return yield* Stream.runCollect(runtime.stream({
        model: ref,
        request: { messages: [{ role: "user", content: "hello" }], temperature: 0.2 },
      }));
    })).pipe(Effect.provide(ModelRuntime.live({
      path: ":memory:",
      config,
      loadPackage: () => Effect.succeed({
        model: (_id: string, settings?: Readonly<Record<string, unknown>>) => {
          providerOptions = settings;
          return languageModel;
        },
      }),
      loadAI: Effect.succeed({
        make: () => ({
          async *stream(request: unknown) {
            aiRequest = request;
            yield { type: "text-delta", text: "live-provider-stream" };
          },
        }),
      }),
    }))),
  );

  assert.deepEqual(Array.from(events), [{ type: "text-delta", text: "live-provider-stream" }]);
  assert.deepEqual(providerOptions, {
    baseURL: "https://gateway.example.test/v1",
    apiKey: "active-runtime-key",
  });
  assert.deepEqual(aiRequest, {
    model: languageModel,
    messages: [{ role: "user", content: "hello" }],
    temperature: 0.2,
  });
  assert.equal(JSON.stringify(config).includes("active-runtime-key"), false);
});
