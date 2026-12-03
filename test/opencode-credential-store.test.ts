import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Effect } from "effect";
import * as CredentialStore from "../packages/core/src/credential-store.js";
import { IntegrationID, IntegrationMethodID } from "../packages/schema/src/integration-id.js";

const integrationID = IntegrationID.make("openai");

test("credential store persists key credentials and selects exactly one active credential", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-credential-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");

  const created = await Effect.runPromise(Effect.gen(function* () {
    const store = yield* CredentialStore.Service;
    const first = yield* store.create({
      integrationID,
      label: "Primary",
      value: CredentialStore.Key.make({ type: "key", key: "secret-one" }),
    });
    const second = yield* store.create({
      integrationID,
      label: "Backup",
      value: CredentialStore.Key.make({ type: "key", key: "secret-two" }),
      activate: false,
    });
    const active = yield* store.active(integrationID);
    const all = yield* store.list(integrationID);
    return { first, second, active, all };
  }).pipe(Effect.provide(CredentialStore.layer({ path }))));

  assert.equal(created.first.active, true);
  assert.equal(created.second.active, false);
  assert.equal(created.active?.id, created.first.id);
  assert.equal(created.all.length, 2);
  assert.equal(created.all[0]?.label, "Primary");

  const reopened = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* CredentialStore.Service;
      const active = yield* store.active(integrationID);
      const all = yield* store.all();
      return { active, all };
    }).pipe(Effect.provide(CredentialStore.layer({ path }))),
  );
  assert.equal(reopened.active?.id, created.first.id);
  assert.equal(reopened.all.length, 2);
  assert.equal(reopened.all.find((item) => item.id === created.second.id)?.value.type, "key");
  assert.equal((statSync(path).mode & 0o777), 0o600);
});

test("credential activation and removal atomically select a replacement", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-credential-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");

  const result = await Effect.runPromise(Effect.gen(function* () {
    const store = yield* CredentialStore.Service;
    const first = yield* store.create({
      integrationID,
      value: CredentialStore.Key.make({ type: "key", key: "first" }),
    });
    const second = yield* store.create({
      integrationID,
      value: CredentialStore.External.make({ type: "external", methodID: IntegrationMethodID.make("env") }),
      activate: false,
    });
    const switched = yield* store.activate(second.id);
    const activeAfterSwitch = yield* store.active(integrationID);
    const removed = yield* store.remove(second.id);
    const activeAfterRemove = yield* store.active(integrationID);
    return { first, second, switched, activeAfterSwitch, removed, activeAfterRemove };
  }).pipe(Effect.provide(CredentialStore.layer({ path }))));

  assert.equal(result.switched, true);
  assert.equal(result.activeAfterSwitch?.id, result.second.id);
  assert.equal(result.removed, true);
  assert.equal(result.activeAfterRemove?.id, result.first.id);
});

test("label-only updates preserve the credential secret and missing IDs are no-ops", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-credential-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ca.db");

  const result = await Effect.runPromise(Effect.gen(function* () {
    const store = yield* CredentialStore.Service;
    const credential = yield* store.create({
      integrationID,
      value: CredentialStore.Key.make({ type: "key", key: "do-not-lose-this" }),
    });
    const updated = yield* store.update(credential.id, { label: "Renamed" });
    const current = yield* store.get(credential.id);
    const missing = yield* store.update(CredentialStore.ID.make("missing"), { label: "Missing" });
    return { updated, current, missing };
  }).pipe(Effect.provide(CredentialStore.layer({ path }))));

  assert.equal(result.updated, true);
  assert.equal(result.current?.label, "Renamed");
  assert.deepEqual(result.current?.value, { type: "key", key: "do-not-lose-this" });
  assert.equal(result.missing, false);
});
