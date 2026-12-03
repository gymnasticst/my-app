import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { Model as ModelSchema } from "../packages/schema/src/model.js";
import * as Model from "../packages/core/src/model.js";
import * as Provider from "../packages/core/src/provider.js";

test("model catalog inherits provider defaults and merges model overlays", async () => {
  const providerID = Provider.ID.make("openai");
  const modelID = Model.ID.make("gpt-4o");
  const provider = {
    ...Provider.Info.empty(providerID),
    package: "@opencode/ai/providers/openai-compatible",
    settings: {
      compaction: { type: "summary" as const },
      encoding: "gzip" as const,
      timeout: 30000,
    },
    headers: { Authorization: "provider-token", "x-shared": "provider" },
    body: { nested: { provider: true, shared: "provider" } },
  };
  const model = {
    ...ModelSchema.Info.default(providerID, modelID),
    settings: { compaction: { type: "native" as const }, customModelOption: true },
    headers: { authorization: "model-token", "x-model": "model" },
    body: { nested: { model: true, shared: "model" } },
  };

  const program = Effect.scoped(Effect.gen(function* () {
    const providers = yield* Provider.Service;
    const models = yield* Model.Service;
    yield* providers.transform((editor) => editor.add({ info: provider, models: [model] }));

    const resolved = yield* models.get(providerID, modelID);
    assert.equal(resolved?.package, provider.package);
    assert.deepEqual(resolved?.settings, {
      compaction: { type: "native" },
      encoding: "gzip",
      customModelOption: true,
    });
    assert.deepEqual(resolved?.headers, {
      authorization: "model-token",
      "x-shared": "provider",
      "x-model": "model",
    });
    assert.deepEqual(resolved?.body, {
      nested: { provider: true, shared: "model", model: true },
    });

    yield* models.transform((editor) => editor.default.set(providerID, modelID));
    assert.equal((yield* models.default())?.id, modelID);
  }));

  await Effect.runPromise(Effect.provide(program, Model.live));
});

test("model catalog separates non-chat models and honors enabled state", async () => {
  const providerID = Provider.ID.make("catalog-test");
  const chatID = Model.ID.make("chat-model");
  const imageID = Model.ID.make("image-model");
  const chat = ModelSchema.Info.default(providerID, chatID);
  const image = { ...ModelSchema.Info.default(providerID, imageID), type: "image" };

  const program = Effect.scoped(Effect.gen(function* () {
    const providers = yield* Provider.Service;
    const models = yield* Model.Service;
    yield* providers.transform((editor) => editor.add({
      info: Provider.Info.empty(providerID),
      models: [chat, image],
    }));

    assert.deepEqual((yield* models.available()).map((model) => model.id), [chatID]);
    assert.deepEqual((yield* models.available(["image"])).map((model) => model.id), [imageID]);

    yield* models.transform((editor) => editor.update(providerID, chatID, (entry) => {
      entry.enabled = false;
    }));
    assert.deepEqual((yield* models.available()).map((model) => model.id), []);
    assert.equal(yield* models.default(), undefined);
  }));

  await Effect.runPromise(Effect.provide(program, Model.live));
});
