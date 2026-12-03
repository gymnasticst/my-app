import assert from "node:assert/strict";
import test from "node:test";
import { Cause, Effect } from "effect";
import * as Provider from "../packages/core/src/provider.js";

test("provider package loader imports a valid module from a data URL", async () => {
  const url = "data:text/javascript,export const model = (id, settings) => ({ id, settings })";
  const loaded = await Effect.runPromise(Provider.loadPackage(url));
  assert.equal(typeof loaded.model, "function");
  assert.deepEqual(loaded.model("fixture-model", { temperature: 0.2 }), {
    id: "fixture-model",
    settings: { temperature: 0.2 },
  });
});

test("provider package loader normalizes package names before importing", async () => {
  let received: string | undefined;
  const loaded = await Effect.runPromise(Provider.loadPackage(
    "aisdk:@opencode-ai/ai/providers/openai",
    async (specifier) => {
      received = specifier;
      return { model: (id: string) => ({ id }) };
    },
  ));
  assert.equal(received, "@opencode/ai/providers/openai");
  assert.deepEqual(loaded.model("gpt-4o"), { id: "gpt-4o" });
});

test("provider package loader rejects modules without the model factory", async () => {
  const result = await Effect.runPromise(Effect.exit(Provider.loadPackage(
    "custom-provider",
    async () => ({ createModel: () => ({}) }),
  )));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof Provider.LoadError);
});
