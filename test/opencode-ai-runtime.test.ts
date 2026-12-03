const effectAPI: AIRuntime.EffectAPI = {
  Message: {
    make: (input) => input,
    tool: (part) => ({ role: "tool", content: [part] }),
    system: (text) => ({ role: "system", content: text }),
    effort: (input = {}) => ({ type: "effort", ...input }),
  },
  Media: { base64: (data, mime) => ({ type: "base64", data, mime }) },
  ReasoningEfforts: ["low", "medium", "high"],
  ToolCallPart: { make: (input) => ({ type: "tool-call", ...input }) },
  ToolResultPart: { make: (input) => ({ type: "tool-result", ...input }) },
  TextPart: { make: (text) => ({ type: "text", text }) },
  SystemPart: { make: (text, options = {}) => ({ type: "text", text, ...options }) },
};

import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Stream } from "effect";
import * as AIRuntime from "../packages/core/src/ai-runtime.js";

test("AI runtime loads the upstream client, streams provider events, and disposes it with scope", async () => {
  const expected = [{ type: "text-delta", text: "hello" }, { type: "finish" }];
  let disposed = false;
  const layer = AIRuntime.layer({
    load: Effect.succeed({
      make: () => ({
        stream: async function* () {
          for (const event of expected) yield event;
        },
        dispose: () => {
          disposed = true;
        },
      }),
    }),
  });
  const program = Effect.gen(function* () {
    const client = yield* AIRuntime.Service;
    return yield* Stream.runCollect(client.stream({ model: "test-model", messages: [] }));
  });
  const events = await Effect.runPromise(Effect.scoped(Effect.provide(program, layer)));
  assert.deepEqual(Array.from(events), expected);
  assert.equal(disposed, true);
});

test("AI runtime reports async provider stream failures as typed stream errors", async () => {
  const layer = AIRuntime.layer({
    load: Effect.succeed({
      make: () => ({
        stream: async function* () {
          yield { type: "text-delta", text: "partial" };
          throw new Error("provider disconnected");
        },
      }),
    }),
  });
  const program = Effect.gen(function* () {
    const client = yield* AIRuntime.Service;
    return yield* Stream.runCollect(client.stream({ model: "test-model", messages: [] }));
  });
  const result = await Effect.runPromise(Effect.exit(Effect.scoped(Effect.provide(program, layer))));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    const error = result.cause.reasons.find((reason) => reason._tag === "Fail");
    assert.ok(error);
    if (error?._tag === "Fail") assert.ok(error.error instanceof AIRuntime.StreamError);
  }
});
