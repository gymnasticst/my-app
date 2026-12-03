import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Cause, Effect, Schema } from "effect";
import { Permission } from "../packages/schema/src/permission.js";
import * as ToolSchema from "../packages/schema/src/tool.js";
import * as PermissionError from "../packages/core/src/permission/error.js";
import * as PermissionPolicy from "../packages/core/src/permission/policy.js";
import * as ToolRegistry from "../packages/core/src/tool.js";
import * as BuiltinTools from "../packages/core/src/tool/builtins.js";

const context = {} as ToolSchema.Context;
const input = Schema.Struct({ value: Schema.String });
const rule = (action: string, resource: string, effect: Permission.Effect): Permission.Rule => ({
  action,
  resource,
  effect,
});
const makeTool = (name: string, permission: string, output = "executed"): ToolSchema.Info<any, any> => ({
  name,
  description: `Tool ${name}`,
  input,
  options: { permission },
  execute: (value) => Effect.succeed({ content: `${output}: ${value.value}` }),
});

test("tool registry registers, lists and removes normalized tools", async () => {
  const result = await Effect.runPromise(Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service;
    const registered = yield* registry.register(makeTool("read file", "read"));
    const listed = yield* registry.list();
    const found = yield* registry.get(registered.id);
    const removed = yield* registry.remove(registered.id);
    const missing = yield* registry.get(registered.id);
    return { registered, listed, found, removed, missing };
  }).pipe(Effect.provide(ToolRegistry.layer)));

  assert.equal(result.registered.id, "read_file");
  assert.equal(result.registered.definition.name, "read_file");
  assert.equal(result.listed.length, 1);
  assert.equal(result.found?.id, "read_file");
  assert.equal(result.removed, true);
  assert.equal(result.missing, undefined);
});

test("tool registry rejects duplicate IDs and invalid namespace names", async () => {
  const result = await Effect.runPromise(Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service;
    yield* registry.register(makeTool("read file", "read"));
    const duplicate = yield* Effect.exit(registry.register(makeTool("read_file", "read")));
    const invalidNamespace = yield* Effect.exit(registry.namespace({ name: "not valid", description: "bad" }));
    return { duplicate, invalidNamespace };
  }).pipe(Effect.provide(ToolRegistry.layer)));

  assert.equal(result.duplicate._tag, "Failure");
  if (result.duplicate._tag === "Failure") {
    assert.ok(Cause.squash(result.duplicate.cause) instanceof ToolRegistry.RegistrationError);
  }
  assert.equal(result.invalidNamespace._tag, "Failure");
  if (result.invalidNamespace._tag === "Failure") {
    assert.ok(Cause.squash(result.invalidNamespace.cause) instanceof ToolRegistry.RegistrationError);
  }
});

test("tool snapshot hides requested tools and filters blanket permission denies", async () => {
  const result = await Effect.runPromise(Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service;
    yield* registry.register(makeTool("read file", "read"));
    yield* registry.register(makeTool("run shell", "shell"));
    yield* registry.register(makeTool("write file", "write"));
    return yield* registry.snapshot(
      PermissionPolicy.fromRules([rule("shell", "*", "deny")]),
      {
        hidden: new Set(["write_file"]),
        authorize: () => Effect.void,
      },
    );
  }).pipe(Effect.provide(ToolRegistry.layer)));

  assert.deepEqual(result.definitions.map((item) => item.name), ["read_file"]);
});

test("tool snapshot executes through the permission callback before the runtime", async () => {
  let authorized = 0;
  const result = await Effect.runPromise(Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service;
    yield* registry.register(makeTool("read file", "read", "read"));
    const snapshot = yield* registry.snapshot(PermissionPolicy.empty, {
      authorize: () => Effect.sync(() => { authorized += 1; }),
    });
    return yield* snapshot.execute({ name: "read_file", input: { value: "README.md" }, context });
  }).pipe(Effect.provide(ToolRegistry.layer)));

  assert.equal(authorized, 1);
  assert.deepEqual(result.content, [{ type: "text", text: "read: README.md" }]);
});

test("tool snapshot refuses execution when the permission callback denies it", async () => {
  const result = await Effect.runPromise(Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service;
    yield* registry.register(makeTool("run shell", "shell"));
    const snapshot = yield* registry.snapshot(PermissionPolicy.empty, {
      authorize: () => Effect.fail(new PermissionError.BlockedError({
        rules: [rule("shell", "*", "deny")],
        permission: "shell",
        resources: ["rm -rf /"],
        reason: "Denied by policy",
      })),
    });
    return yield* Effect.exit(snapshot.execute({ name: "run_shell", input: { value: "rm -rf /" }, context }));
  }).pipe(Effect.provide(ToolRegistry.layer)));

  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    assert.ok(Cause.squash(result.cause) instanceof PermissionError.BlockedError);
    assert.equal(Cause.squash(result.cause).message, "Denied by policy");
  }
});

test("tool snapshot returns a structured error for names outside its captured registry", async () => {
  const result = await Effect.runPromise(Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service;
    const snapshot = yield* registry.snapshot(PermissionPolicy.empty, { authorize: () => Effect.void });
    return yield* Effect.exit(snapshot.execute({ name: "missing_tool", input: {}, context }));
  }).pipe(Effect.provide(ToolRegistry.layer)));

  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    assert.ok(Cause.squash(result.cause) instanceof ToolSchema.Error);
    assert.match(Cause.squash(result.cause).message, /not available for this request/);
  }
});


test("filesystem built-ins register against the new Tool Registry without legacy backend imports", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codeagent-builtin-tools-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const registered = await Effect.runPromise(Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service;
    yield* BuiltinTools.registerFilesystem(registry, directory);
    return yield* registry.list();
  }).pipe(Effect.provide(ToolRegistry.layer)));

  assert.deepEqual(registered.map((tool) => tool.id), ["edit", "glob", "grep", "read", "write"]);
  assert.deepEqual(registered.map((tool) => tool.options?.permission), ["edit", "glob", "grep", "read", "edit"]);
});
