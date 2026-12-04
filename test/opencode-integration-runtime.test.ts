import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Cause, Effect } from "effect";
import * as IntegrationRuntime from "../packages/core/src/integration-runtime.js";
import { IntegrationID, IntegrationMethodID } from "../packages/schema/src/integration-id.js";
import { Credential as CredentialSchema } from "../packages/schema/src/credential.js";
import * as OAuthAttemptRuntime from "../packages/core/src/oauth-attempt-runtime.js";

const integrationID = IntegrationID.make("openai");

test("integration runtime registers methods and creates/resolves an active key connection", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-integration-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");

  const result = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [
        { type: "key", label: "API key" },
        { type: "env", names: ["CODEAGENT_TEST_OPENAI_KEY"] },
      ],
    });
    const saved = yield* integrations.connection.key({
      integrationID,
      key: "stored-openai-secret",
      label: "Primary",
    });
    const active = yield* integrations.connection.active(integrationID);
    const resolved = active ? yield* integrations.connection.resolve(active) : undefined;
    const info = yield* integrations.get(integrationID);
    return { saved, active, resolved, info };
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.equal(result.saved.active, true);
  assert.equal(result.active?.type, "credential");
  if (result.active?.type === "credential") assert.equal(result.active.id, result.saved.id);
  assert.deepEqual(result.resolved, { type: "key", key: "stored-openai-secret" });
  assert.equal(result.info?.name, "OpenAI");
  assert.equal(result.info?.connections.length, 1);
});

test("integration runtime resolves environment connections when no saved credential is active", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-integration-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");
  const variable = "CODEAGENT_TEST_PROVIDER_TOKEN";
  const previous = process.env[variable];
  process.env[variable] = "environment-secret";
  t.after(() => {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
  });

  const result = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [{ type: "env", names: [variable] }],
    });
    const active = yield* integrations.connection.active(integrationID);
    return {
      active,
      value: active ? yield* integrations.connection.resolve(active) : undefined,
    };
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.deepEqual(result.active, { type: "env", name: variable });
  assert.deepEqual(result.value, { type: "key", key: "environment-secret" });
});

test("integration runtime activation and removal update the selected connection", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-integration-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");

  const result = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [{ type: "key" }],
    });
    const first = yield* integrations.connection.key({ integrationID, key: "first-key" });
    const second = yield* integrations.connection.key({ integrationID, key: "second-key" });
    yield* integrations.connection.activate(first.id);
    const selected = yield* integrations.connection.active(integrationID);
    yield* integrations.connection.remove(first.id);
    const replacement = yield* integrations.connection.active(integrationID);
    return { first, second, selected, replacement };
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.equal(result.selected?.type, "credential");
  if (result.selected?.type === "credential") assert.equal(result.selected.id, result.first.id);
  assert.equal(result.replacement?.type, "credential");
  if (result.replacement?.type === "credential") assert.equal(result.replacement.id, result.second.id);
});

test("integration runtime refuses key methods whose form flow is not implemented", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-integration-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");

  const result = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [{
        type: "key",
        form: [{ key: "organization", type: "string", required: true }],
      }],
    });
    return yield* Effect.exit(integrations.connection.key({ integrationID, key: "key" }));
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    assert.ok(Cause.squash(result.cause) instanceof IntegrationRuntime.FormFlowUnavailableError);
  }
});

test("integration runtime validates key method forms before storing credentials", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-integration-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");

  const result = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [{
        type: "key",
        form: [{ key: "organization", type: "string", required: true, minLength: 3 }],
      }],
    });
    const invalid = yield* Effect.exit(integrations.connection.key({
      integrationID,
      key: "stored-key",
      answer: { organization: "x" },
    }));
    const valid = yield* integrations.connection.key({
      integrationID,
      key: "stored-key",
      answer: { organization: "acme" },
    });
    return { invalid, valid };
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.equal(result.invalid._tag, "Failure");
  if (result.invalid._tag === "Failure") {
    assert.ok(Cause.squash(result.invalid.cause) instanceof IntegrationRuntime.InvalidAnswerError);
  }
  assert.equal(result.valid.value.type, "key");
  if (result.valid.value.type === "key") assert.equal(result.valid.value.metadata?.organization, "acme");
});

test("integration runtime completes OAuth code attempts, refreshes tokens and revokes on removal", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-oauth-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");
  const methodID = IntegrationMethodID.make("device-login");
  let revoked = false;

  const result = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    const method = { id: methodID, type: "oauth" as const, label: "Device login" };
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [method],
      implementations: [{
        integrationID,
        method,
        authorize: () => Effect.succeed({
          mode: "code" as const,
          url: "https://auth.example.test/authorize",
          instructions: "Enter the device code",
          callback: (code: string) => Effect.succeed(CredentialSchema.OAuth.make({
            type: "oauth",
            methodID,
            access: `access-${code}`,
            refresh: "refresh-token",
            expires: 0,
          })),
        }),
        refresh: (credential) => Effect.succeed(CredentialSchema.OAuth.make({
          ...credential,
          access: "refreshed-access",
          expires: Date.now() + 60 * 60 * 1000,
        })),
        revoke: () => Effect.sync(() => { revoked = true; }),
      }],
    });

    const attempt = yield* integrations.oauth.connect({ integrationID, methodID });
    const pending = yield* integrations.oauth.status({ integrationID, attemptID: attempt.attemptID });
    const missingCode = yield* Effect.exit(integrations.oauth.complete({
      integrationID,
      attemptID: attempt.attemptID,
    }));
    yield* integrations.oauth.complete({
      integrationID,
      attemptID: attempt.attemptID,
      code: "device-code",
    });
    const completed = yield* integrations.oauth.status({ integrationID, attemptID: attempt.attemptID });
    const connection = yield* integrations.connection.active(integrationID);
    const credential = connection ? yield* integrations.connection.resolve(connection) : undefined;
    if (connection?.type === "credential") yield* integrations.connection.remove(connection.id);
    const afterRemove = yield* integrations.connection.active(integrationID);
    return { attempt, pending, missingCode, completed, credential, afterRemove };
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.equal(result.attempt.mode, "code");
  assert.equal(result.pending.status, "pending");
  assert.equal(result.missingCode._tag, "Failure");
  if (result.missingCode._tag === "Failure") {
    assert.ok(Cause.squash(result.missingCode.cause) instanceof OAuthAttemptRuntime.CodeRequiredError);
  }
  assert.equal(result.completed.status, "complete");
  assert.equal(result.credential?.type, "oauth");
  if (result.credential?.type === "oauth") {
    assert.equal(result.credential.methodID, methodID);
    assert.equal(result.credential.access, "refreshed-access");
    assert.equal(result.credential.refresh, "refresh-token");
    assert.ok(result.credential.expires > Date.now());
  }
  assert.equal(result.afterRemove, undefined);
  assert.equal(revoked, true);
});

test("integration runtime submits pasted redirects for automatic OAuth attempts", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-oauth-auto-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");
  const methodID = IntegrationMethodID.make("browser-login");
  const redirect = "http://localhost:1455/callback?code=authorization-code";
  let submitted: string | undefined;

  await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    const method = { id: methodID, type: "oauth" as const, label: "Browser login" };
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [method],
      implementations: [{
        integrationID,
        method,
        authorize: () => Effect.succeed({
          mode: "auto" as const,
          url: "https://auth.example.test/authorize",
          instructions: "Open the authorization URL, then paste the localhost redirect here",
          callback: Effect.never,
          submit: (value: string) => Effect.sync(() => { submitted = value; }),
        }),
      }],
    });

    const attempt = yield* integrations.oauth.connect({ integrationID, methodID });
    assert.equal(attempt.mode, "auto");
    assert.equal(attempt.paste, true);
    yield* integrations.oauth.complete({
      integrationID,
      attemptID: attempt.attemptID,
      code: redirect,
    });
    assert.equal(submitted, redirect);
    yield* integrations.oauth.cancel({ integrationID, attemptID: attempt.attemptID });
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));
});

test("OAuth credentials survive a runtime restart and refresh before the next provider request", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-oauth-restart-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");
  const methodID = IntegrationMethodID.make("restart-login");

  await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    const method = { id: methodID, type: "oauth" as const, label: "Restart login" };
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [method],
      implementations: [{
        integrationID,
        method,
        authorize: () => Effect.succeed({
          mode: "code" as const,
          url: "https://auth.example.test/authorize",
          instructions: "Enter the authorization code",
          callback: (code: string) => Effect.succeed(CredentialSchema.OAuth.make({
            type: "oauth",
            methodID,
            access: "initial-" + code,
            refresh: "persistent-refresh-token",
            expires: 0,
          })),
        }),
      }],
    });
    const attempt = yield* integrations.oauth.connect({ integrationID, methodID });
    yield* integrations.oauth.complete({ integrationID, attemptID: attempt.attemptID, code: "restart" });
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  const restored = await Effect.runPromise(Effect.gen(function* () {
    const integrations = yield* IntegrationRuntime.Service;
    const method = { id: methodID, type: "oauth" as const, label: "Restart login" };
    yield* integrations.register({
      id: integrationID,
      name: "OpenAI",
      methods: [method],
      implementations: [{
        integrationID,
        method,
        authorize: () => Effect.fail(new Error("Authorization should not run during restore")),
        refresh: (credential) => Effect.succeed(CredentialSchema.OAuth.make({
          ...credential,
          access: "refreshed-after-restart",
          expires: Date.now() + 60 * 60 * 1000,
        })),
      }],
    });
    const active = yield* integrations.connection.active(integrationID);
    const credential = active ? yield* integrations.connection.resolve(active) : undefined;
    return { active, credential };
  }).pipe(Effect.provide(IntegrationRuntime.live({ path }))));

  assert.equal(restored.active?.type, "credential");
  assert.equal(restored.credential?.type, "oauth");
  if (restored.credential?.type === "oauth") {
    assert.equal(restored.credential.access, "refreshed-after-restart");
    assert.equal(restored.credential.refresh, "persistent-refresh-token");
    assert.ok(restored.credential.expires > Date.now());
  }
});
