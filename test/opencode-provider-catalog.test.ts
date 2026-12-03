import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { Model } from "../packages/schema/src/model.js";
import * as Provider from "../packages/core/src/provider.js";

test("provider catalog stores immutable provider and model definitions", async () => {
  const providerID = Provider.ID.make("openai");
  const modelID = Model.ID.make("gpt-4o");
  const input = Provider.Info.empty(providerID);
  const model = Model.Info.default(providerID, modelID);

  const program = Effect.scoped(Effect.gen(function* () {
    const catalog = yield* Provider.Service;
    yield* catalog.transform((editor) => editor.add({ info: input, models: [model] }));

    const first = yield* catalog.get(providerID);
    assert.equal(first?.id, providerID);

    const initial = yield* catalog.snapshot();
    assert.equal(initial.records.get(providerID)?.models.get(modelID)?.name, modelID);

    yield* catalog.transform((editor) => {
      editor.update(providerID, (provider) => {
        provider.name = "OpenAI Custom";
      });
      editor.models.update(providerID, modelID, (entry) => {
        entry.name = "GPT-4o Custom";
      });
    });

    const updated = yield* catalog.snapshot();
    assert.equal(updated.records.get(providerID)?.provider.name, "OpenAI Custom");
    assert.equal(updated.records.get(providerID)?.models.get(modelID)?.name, "GPT-4o Custom");

    const all = yield* catalog.all();
    assert.deepEqual(all.map((provider) => provider.id), [providerID]);
  }));

  await Effect.runPromise(Effect.provide(program, Provider.live));
});

test("provider catalog removes providers and individual model definitions", async () => {
  const providerID = Provider.ID.make("anthropic");
  const modelID = Model.ID.make("claude-sonnet");
  const program = Effect.scoped(Effect.gen(function* () {
    const catalog = yield* Provider.Service;
    yield* catalog.transform((editor) => {
      editor.add({ info: Provider.Info.empty(providerID), models: [Model.Info.default(providerID, modelID)] });
    });
    yield* catalog.transform((editor) => editor.models.remove(providerID, modelID));

    const withoutModel = yield* catalog.snapshot();
    assert.equal(withoutModel.records.get(providerID)?.models.size, 0);

    yield* catalog.transform((editor) => editor.remove(providerID));
    assert.equal((yield* catalog.snapshot()).records.has(providerID), false);
  }));

  await Effect.runPromise(Effect.provide(program, Provider.live));
});
