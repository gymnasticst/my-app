/**
 * Adapted from OpenCode packages/core/src/tool.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This first registry slice covers direct tools, stable definitions, permission filtering and execution snapshots.
 * Code Mode, plugin hooks, image normalization and dynamic catalog layers remain separate parity work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export * as ToolRegistry from "./tool.js";

import { Context, Effect, Layer, Schema } from "effect";
import * as ToolSchema from "../../schema/src/tool.js";
import * as PermissionPolicy from "./permission/policy.js";
import * as PermissionError from "./permission/error.js";
import * as ToolRuntime from "./tool/runtime.js";

export class RegistrationError extends Schema.TaggedError<RegistrationError>()("Tool.RegistrationError", {
  name: Schema.String,
  message: Schema.String,
}) {}

export type RegisteredTool = ToolSchema.Info<any, any> & {
  readonly id: string;
  readonly definition: ToolRuntime.ToolDefinition;
};

export interface SnapshotOptions {
  readonly hidden?: ReadonlySet<string>;
  /** Must perform the session's interactive permission assertion before tool code executes. */
  readonly authorize: (input: {
    readonly tool: RegisteredTool;
    readonly input: unknown;
    readonly context: ToolSchema.Context;
  }) => Effect.Effect<void, PermissionError.Error>;
}

export interface Snapshot {
  readonly definitions: ReadonlyArray<ToolRuntime.ToolDefinition>;
  readonly execute: (input: {
    readonly name: string;
    readonly input: unknown;
    readonly context: ToolSchema.Context;
  }) => Effect.Effect<ToolRuntime.NormalizedResult, ToolSchema.Error | PermissionError.Error>;
}

export interface Interface {
  readonly list: () => Effect.Effect<ReadonlyArray<RegisteredTool>>;
  readonly get: (id: string) => Effect.Effect<RegisteredTool | undefined>;
  readonly namespace: (namespace: ToolSchema.Namespace) => Effect.Effect<void, RegistrationError>;
  readonly register: (tool: ToolSchema.Info<any, any>) => Effect.Effect<RegisteredTool, RegistrationError>;
  readonly remove: (id: string) => Effect.Effect<boolean>;
  readonly snapshot: (
    policy: PermissionPolicy.Policy,
    options: SnapshotOptions,
  ) => Effect.Effect<Snapshot>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Tool") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const tools = new Map<string, RegisteredTool>();
    const namespaces = new Map<string, ToolSchema.Namespace>();

    const list: Interface["list"] = () =>
      Effect.sync(() => Array.from(tools.values()).sort((left, right) => left.id.localeCompare(right.id)));

    const get: Interface["get"] = (id) => Effect.sync(() => tools.get(id));

    const namespace: Interface["namespace"] = (value) =>
      Effect.gen(function* () {
        const name = value.name.trim();
        if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(name))
          return yield* new RegistrationError({ name: value.name, message: "Invalid tool namespace" });
        const current = namespaces.get(name);
        if (current && current.description !== value.description)
          return yield* new RegistrationError({ name, message: "Tool namespace is already registered with a different description" });
        namespaces.set(name, { ...value, name });
      });

    const register: Interface["register"] = (tool) =>
      Effect.gen(function* () {
        const id = ToolRuntime.effectiveName(tool);
        if (!tool.name.trim() || !id)
          return yield* new RegistrationError({ name: tool.name, message: "Tool name cannot be empty" });
        if (tools.has(id))
          return yield* new RegistrationError({ name: tool.name, message: `Tool is already registered: ${id}` });
        const definition = yield* Effect.try({
          try: () => ToolRuntime.definition(tool),
          catch: (cause) =>
            new RegistrationError({
              name: tool.name,
              message: cause instanceof Error ? cause.message : String(cause),
            }),
        });
        const registered: RegisteredTool = { ...tool, id, definition };
        tools.set(id, registered);
        return registered;
      });

    const remove: Interface["remove"] = (id) =>
      Effect.sync(() => tools.delete(id));

    const snapshot: Interface["snapshot"] = (policy, options) =>
      Effect.gen(function* () {
        const visible = Array.from(tools.values())
          .filter((tool) => !options.hidden?.has(tool.id))
          .filter((tool) => !PermissionPolicy.isActionDenied(policy, tool.options?.permission ?? tool.id))
          .sort((left, right) => left.id.localeCompare(right.id));
        const byName = new Map(visible.map((tool) => [tool.definition.name, tool]));
        const definitions = visible.map((tool) => tool.definition);
        const execute: Snapshot["execute"] = (input) =>
          Effect.gen(function* () {
            const tool = byName.get(input.name);
            if (!tool)
              return yield* new ToolSchema.Error({ message: `Tool is not available for this request: ${input.name}` });
            yield* options.authorize({ tool, input: input.input, context: input.context });
            return yield* ToolRuntime.execute(tool, input.input, input.context);
          });
        return { definitions, execute };
      });

    return Service.of({ list, get, namespace, register, remove, snapshot });
  }),
);
