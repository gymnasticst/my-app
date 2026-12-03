import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Schema } from "effect";
import { z } from "zod";
import * as Tool from "../packages/schema/src/tool.js";
import * as PermissionError from "../packages/core/src/permission/error.js";
import * as ToolRuntime from "../packages/core/src/tool/runtime.js";

const context = {} as Tool.Context;

test("tool names are normalized and namespaced consistently", () => {
  assert.equal(ToolRuntime.normalizedName({ name: "read file/path" }), "read_file_path");
  assert.equal(ToolRuntime.effectiveName({ name: "read file/path" }), "read_file_path");
  assert.equal(ToolRuntime.effectiveName({ name: "read file/path", options: { namespace: "fs.local" } }), "fs_local_read_file_path");
  assert.equal(ToolRuntime.defaultCodeMode({ options: undefined }), true);
  assert.equal(ToolRuntime.defaultCodeMode({ options: { codemode: false } }), false);
});

test("tool definitions expose validated JSON input and output schemas", () => {
  const input = Schema.Struct({ path: Schema.String });
  const output = Schema.Struct({ found: Schema.Boolean });
  const definition = ToolRuntime.definition({
    name: "read_file",
    description: "Read a file",
    input,
    output,
    execute: () => Effect.succeed({ output: { found: true }, content: "ok" }),
  });

  assert.equal(definition.type, "tool");
  assert.equal(definition.name, "read_file");
  assert.equal(definition.description, "Read a file");
  assert.equal(definition.inputSchema.type, "object");
  assert.equal(definition.outputSchema?.type, "object");
});

test("tool definitions apply Code Mode name, description and schema overrides", () => {
  const input = Schema.Struct({ command: Schema.String });
  const override = Schema.Struct({ script: Schema.String });
  const tool = {
    name: "run command",
    description: "Run a command",
    input,
    options: {
      namespace: "terminal.shell",
      codemode: { description: "Run a script", input: override },
    },
    execute: () => Effect.succeed({ content: "ok" }),
  };
  const definition = ToolRuntime.definition(tool, true);
  assert.equal(definition.name, "terminal_shell_run_command");
  assert.equal(definition.description, "Run a script");
  assert.deepEqual(definition.inputSchema.required, ["script"]);
});

test("tool execution validates input, normalizes content and encodes output", async () => {
  const input = Schema.Struct({ command: Schema.String });
  const output = Schema.Struct({ exitCode: Schema.Number });
  const result = await Effect.runPromise(ToolRuntime.execute({
    name: "bash",
    description: "Run shell",
    input,
    output,
    execute: (value) => Effect.succeed({
      output: { exitCode: value.command === "true" ? 0 : 1 },
      content: "finished",
      metadata: { cwd: "/workspace" },
    }),
  }, { command: "true" }, context));

  assert.deepEqual(result.output, { exitCode: 0 });
  assert.deepEqual(result.content, [{ type: "text", text: "finished" }]);
  assert.deepEqual(result.metadata, { cwd: "/workspace" });
});

test("tool execution rejects invalid input with a structured Tool.Error", async () => {
  const input = Schema.Struct({ command: Schema.String });
  const result = await Effect.runPromise(Effect.exit(ToolRuntime.execute({
    name: "bash",
    description: "Run shell",
    input,
    execute: () => Effect.succeed({ content: "must not run" }),
  }, { command: 42 }, context)));

  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") {
    const error = Effect.Cause.squash(result.cause);
    assert.ok(error instanceof Tool.Error);
    assert.match(error.message, /Invalid arguments for tool "bash"/);
    assert.match(error.message, /command/);
  }
});

test("tool execution rejects invalid output and missing declared output", async () => {
  const input = Schema.Struct({ command: Schema.String });
  const output = Schema.Struct({ exitCode: Schema.Number });
  const invalid = await Effect.runPromise(Effect.exit(ToolRuntime.execute({
    name: "bash",
    description: "Run shell",
    input,
    output,
    execute: () => Effect.succeed({ output: { exitCode: "zero" }, content: "bad" }),
  }, { command: "true" }, context)));
  assert.equal(invalid._tag, "Failure");
  if (invalid._tag === "Failure") assert.match(Effect.Cause.squash(invalid.cause).message, /invalid value for its output schema/i);

  const missing = await Effect.runPromise(Effect.exit(ToolRuntime.execute({
    name: "bash",
    description: "Run shell",
    input,
    output,
    execute: () => Effect.succeed({ content: "missing output" }),
  }, { command: "true" }, context)));
  assert.equal(missing._tag, "Failure");
  if (missing._tag === "Failure") assert.match(Effect.Cause.squash(missing.cause).message, /did not return its declared output/i);
});

test("standard-schema inputs validate and convert to JSON Schema", async () => {
  const input = z.object({ command: z.string() });
  const definition = ToolRuntime.definition({
    name: "bash",
    description: "Run shell",
    input,
    execute: (value) => Effect.succeed({ content: value.command }),
  });
  assert.equal(definition.inputSchema.type, "object");
  const result = await Effect.runPromise(ToolRuntime.execute({
    name: "bash",
    description: "Run shell",
    input,
    execute: (value) => Effect.succeed({ content: value.command }),
  }, { command: "echo ready" }, context));
  assert.deepEqual(result.content, [{ type: "text", text: "echo ready" }]);
});

test("permission denial and correction survive nested Tool.Error wrappers", async () => {
  const input = Schema.Struct({});
  const blocked = new PermissionError.BlockedError({
    rules: [{ action: "bash", resource: "*", effect: "deny" }],
    permission: "bash",
    resources: ["rm -rf /"],
    reason: "Command blocked by policy",
  });
  const blockedResult = await Effect.runPromise(Effect.exit(ToolRuntime.execute({
    name: "bash",
    description: "Run shell",
    input,
    execute: () => Effect.fail(new Tool.Error({ message: "generic wrapper", error: new Tool.Error({ message: "inner", error: blocked }) })),
  }, {}, context)));
  assert.equal(blockedResult._tag, "Failure");
  if (blockedResult._tag === "Failure") assert.equal(Effect.Cause.squash(blockedResult.cause).message, "Command blocked by policy");

  const corrected = new PermissionError.CorrectedError({ feedback: "Use a read-only command instead" });
  const correctedResult = await Effect.runPromise(Effect.exit(ToolRuntime.execute({
    name: "bash",
    description: "Run shell",
    input,
    execute: () => Effect.fail(new Tool.Error({ message: "generic wrapper", error: corrected, metadata: { request: "permission" } })),
  }, {}, context)));
  assert.equal(correctedResult._tag, "Failure");
  if (correctedResult._tag === "Failure") assert.equal(Effect.Cause.squash(correctedResult.cause).message, "Use a read-only command instead");
});

test("tool content normalization handles empty output and safe stringification", () => {
  assert.deepEqual(ToolRuntime.normalizeContent("hello"), [{ type: "text", text: "hello" }]);
  assert.deepEqual(ToolRuntime.normalizeContent([], { ok: true }), [{ type: "text", text: "{\"ok\":true}" }]);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(ToolRuntime.stringify(circular), "[object Object]");
});
