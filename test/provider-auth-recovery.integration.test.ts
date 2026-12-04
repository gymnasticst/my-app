import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Cause, Effect, ManagedRuntime, Stream } from "effect";
import * as IntegrationRuntime from "../packages/core/src/integration-runtime.js";
import * as ModelRuntime from "../packages/core/src/model-runtime.js";
import { IntegrationID, IntegrationMethodID } from "../packages/schema/src/integration-id.js";
import { Credential as CredentialSchema } from "../packages/schema/src/credential.js";
import * as OAuthAttemptRuntime from "../packages/core/src/oauth-attempt-runtime.js";
import type { ProviderPackage } from "../packages/core/src/provider.js";
import type { AIRuntime } from "../packages/core/src/ai-runtime.js";

const providerConfig = {
  providers: {
    anthropic: {
      name: "Anthropic",
      package: "@opencode/ai/providers/anthropic",
      env: ["ANTHROPIC_API_KEY"],
      models: {
        "claude-sonnet-test": {
          name: "Claude Sonnet Test",
          capabilities: { tools: true, input: ["text"], output: ["text"] },
          limit: { context: 200000, output: 8192 },
        },
      },
    },
  },
};

test("OAuth authorization, token refresh failure, disconnect and reauthorization recover", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-oauth-recovery-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "credentials.db");
  const integrationID = IntegrationID.make("anthropic");
  const methodID = IntegrationMethodID.make("browser-login");
  let rejectAuthorization = true;
  let rejectRefresh = true;
  let revoked = 0;

  const result = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    const method = { id: methodID, type: "oauth" as const, label: "Browser login" };
    yield* integrations.register({
      id: integrationID,
      name: "Anthropic",
      methods: [method],
      implementations: [{
        integrationID,
        method,
        authorize: () => rejectAuthorization
          ? Effect.fail(new Error("access_denied"))
          : Effect.succeed({
              mode: "code" as const,
              url: "https://auth.example.test/authorize",
              instructions: "Complete authorization and enter the code",
              callback: (code: string) => Effect.succeed(CredentialSchema.OAuth.make({
                type: "oauth",
                methodID,
                access: "access-" + code,
                refresh: "refresh-token",
                expires: rejectRefresh ? 0 : Date.now() + 60 * 60 * 1000,
              })),
            }),
        refresh: () => rejectRefresh
          ? Effect.fail(new Error("invalid_grant: refresh token revoked"))
          : Effect.succeed(CredentialSchema.OAuth.make({
              type: "oauth",
              methodID,
              access: "recovered-access",
              refresh: "recovered-refresh",
              expires: Date.now() + 60 * 60 * 1000,
            })),
        revoke: () => Effect.sync(() => { revoked += 1; }),
      }],
    });

    const authorizationFailure = yield* Effect.exit(integrations.oauth.connect({ integrationID, methodID }));
    rejectAuthorization = false;
    const firstAttempt = yield* integrations.oauth.connect({ integrationID, methodID });
    yield* integrations.oauth.complete({
      integrationID,
      attemptID: firstAttempt.attemptID,
      code: "first-login",
    });
    const firstConnection = yield* integrations.connection.active(integrationID);
    const refreshFailure = firstConnection
      ? yield* Effect.exit(integrations.connection.resolve(firstConnection))
      : undefined;
    if (firstConnection?.type === "credential") {
      yield* integrations.connection.remove(firstConnection.id);
    }
    const afterDisconnect = yield* integrations.connection.active(integrationID);
    const revokedAfterDisconnect = revoked;
    rejectRefresh = false;
    const retryAttempt = yield* integrations.oauth.connect({ integrationID, methodID });
    yield* integrations.oauth.complete({
      integrationID,
      attemptID: retryAttempt.attemptID,
      code: "reconnected",
    });
    const retryConnection = yield* integrations.connection.active(integrationID);
    const recovered = retryConnection
      ? yield* integrations.connection.resolve(retryConnection)
      : undefined;
    return {
      authorizationFailure,
      firstAttempt,
      refreshFailure,
      afterDisconnect,
      revokedAfterDisconnect,
      retryAttempt,
      recovered,
    };
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.equal(result.authorizationFailure._tag, "Failure");
  if (result.authorizationFailure._tag === "Failure") {
    assert.ok(Cause.squash(result.authorizationFailure.cause) instanceof OAuthAttemptRuntime.AuthorizationError);
    assert.match(String(Cause.squash(result.authorizationFailure.cause)), /access_denied/);
  }
  assert.equal(result.firstAttempt.mode, "code");
  assert.equal(result.refreshFailure?._tag, "Failure");
  if (result.refreshFailure?._tag === "Failure") {
    assert.ok(Cause.squash(result.refreshFailure.cause) instanceof OAuthAttemptRuntime.AuthorizationError);
    assert.match(String(Cause.squash(result.refreshFailure.cause)), /invalid_grant/);
  }
  assert.equal(result.afterDisconnect, undefined);
  assert.equal(result.revokedAfterDisconnect, 1);
  assert.equal(result.retryAttempt.mode, "code");
  assert.equal(result.recovered?.type, "oauth");
  if (result.recovered?.type === "oauth") {
    assert.equal(result.recovered.access, "access-reconnected");
    assert.equal(result.recovered.refresh, "refresh-token");
    assert.ok(result.recovered.expires > Date.now());
  }
});

test("a failed provider request can recover after disconnecting an invalid key and reconnecting", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-provider-recovery-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "credentials.db");
  const observed: { key?: string } = {};
  const providerPackage: ProviderPackage = {
    model: (_modelID, settings) => {
      observed.key = typeof settings?.apiKey === "string" ? settings.apiKey : undefined;
      return { settings };
    },
  };
  const ai: AIRuntime.Module = {
    make: () => ({
      async *stream() {
        if (observed.key !== "valid-reconnected-key") {
          throw new Error("401 Unauthorized: invalid API key");
        }
        yield { type: "text-delta", text: "recovered-provider-response" };
      },
    }),
  };
  const runtime = ManagedRuntime.make(ModelRuntime.live({
    path,
    config: providerConfig,
    loadPackage: () => Effect.succeed(providerPackage),
    loadAI: Effect.succeed(ai),
  }));

  try {
    const failed = await runtime.runPromise(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      const saved = yield* integrations.connection.key({
        integrationID: IntegrationRuntime.ID.make("anthropic"),
        key: "invalid-key",
      });
      const models = yield* ModelRuntime.Service;
      const attempt = yield* Effect.exit(Stream.runCollect(models.stream({
        model: { providerID: "anthropic", id: "claude-sonnet-test" },
        request: { messages: [] },
      })));
      return { saved, attempt };
    }));

    assert.equal(failed.attempt._tag, "Failure");
    assert.match(String(Cause.squash((failed.attempt as Extract<typeof failed.attempt, { _tag: "Failure" }>).cause)), /401 Unauthorized/);

    const recovered = await runtime.runPromise(Effect.gen(function* () {
      const integrations = yield* IntegrationRuntime.Service;
      const active = yield* integrations.connection.active(IntegrationRuntime.ID.make("anthropic"));
      assert.equal(active?.type, "credential");
      if (active?.type === "credential") yield* integrations.connection.remove(active.id);
      const disconnected = yield* integrations.connection.active(IntegrationRuntime.ID.make("anthropic"));
      const saved = yield* integrations.connection.key({
        integrationID: IntegrationRuntime.ID.make("anthropic"),
        key: "valid-reconnected-key",
      });
      const reconnected = yield* integrations.connection.active(IntegrationRuntime.ID.make("anthropic"));
      const credential = reconnected ? yield* integrations.connection.resolve(reconnected) : undefined;
      const models = yield* ModelRuntime.Service;
      const events = yield* Stream.runCollect(models.stream({
        model: { providerID: "anthropic", id: "claude-sonnet-test" },
        request: { messages: [] },
      }));
      return { disconnected, saved, reconnected, credential, events: Array.from(events) };
    }));

    assert.equal(recovered.disconnected, undefined);
    assert.equal(recovered.reconnected?.type, "credential");
    assert.equal(recovered.credential?.type, "key");
    if (recovered.credential?.type === "key") assert.equal(recovered.credential.key, "valid-reconnected-key");
    assert.equal(observed.key, "valid-reconnected-key");
    assert.deepEqual(recovered.events, [{ type: "text-delta", text: "recovered-provider-response" }]);
  } finally {
    await runtime.dispose();
  }
});
