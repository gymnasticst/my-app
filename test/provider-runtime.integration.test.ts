import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect, ManagedRuntime, Stream } from "effect";
import * as IntegrationRuntime from "../packages/core/src/integration-runtime.js";
import * as ModelRuntime from "../packages/core/src/model-runtime.js";
import type { ProviderPackage } from "../packages/core/src/provider.js";
import type { AIRuntime } from "../packages/core/src/ai-runtime.js";

const config = {
  providers: {
    anthropic: {
      name: "Anthropic",
      package: "@opencode/ai/providers/anthropic",
      env: ["ANTHROPIC_API_KEY"],
      models: {
        "claude-sonnet-test": {
          name: "Claude Sonnet Test",
          capabilities: {
            tools: true,
            input: ["text"],
            output: ["text"],
            reasoning: { supported: true },
          },
          limit: { context: 200000, output: 8192 },
        },
      },
    },
  },
};

function runtime(path: string, observed: { key?: string; model?: string }) {
  const providerPackage: ProviderPackage = {
    model: (modelID, settings) => {
      observed.model = modelID;
      observed.key = typeof settings?.apiKey === "string" ? settings.apiKey : undefined;
      return { modelID, settings };
    },
  };
  const ai: AIRuntime.Module = {
    make: () => ({
      async *stream(request) {
        const model = (request as { model?: { modelID?: string } }).model;
        yield { type: "text-delta", text: "request accepted" };
        observed.model = model?.modelID;
      },
    }),
  };
  return ManagedRuntime.make(ModelRuntime.live({
    path,
    config,
    loadPackage: () => Effect.succeed(providerPackage),
    loadAI: Effect.succeed(ai),
  }));
}

test("Anthropic connection survives runtime restart and sends a request through Provider Core", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-provider-e2e-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "credentials.db");
  const firstObserved: { key?: string; model?: string } = {};
  const first = runtime(path, firstObserved);

  const saved = await first.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    return yield* integrations.connection.key({
      integrationID: IntegrationRuntime.ID.make("anthropic"),
      key: "anthropic-test-secret",
      label: "Integration test",
    });
  }));
  assert.equal(saved.active, true);
  await first.dispose();

  const afterRestart: { key?: string; model?: string } = {};
  const second = runtime(path, afterRestart);
  try {
    const result = await second.runPromise(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      const active = yield* integrations.connection.active(IntegrationRuntime.ID.make("anthropic"));
      const credential = active ? yield* integrations.connection.resolve(active) : undefined;
      const models = yield* ModelRuntime.Service;
      const events = yield* Stream.runCollect(models.stream({
        model: { providerID: "anthropic", id: "claude-sonnet-test" },
        request: { messages: [] },
      }));
      return { active, credential, events: Array.from(events) };
    }));

    assert.equal(result.active?.type, "credential");
    assert.equal(result.credential?.type, "key");
    if (result.credential?.type === "key") assert.equal(result.credential.key, "anthropic-test-secret");
    assert.equal(afterRestart.key, "anthropic-test-secret");
    assert.equal(afterRestart.model, "claude-sonnet-test");
    assert.deepEqual(result.events, [{ type: "text-delta", text: "request accepted" }]);
  } finally {
    await second.dispose();
  }
});
