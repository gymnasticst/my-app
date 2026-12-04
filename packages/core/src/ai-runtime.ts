import { pathToFileURL } from "node:url";
import { Context, Effect, Layer, Stream } from "effect";
import * as Npm from "./npm.js";

export interface Client {
  readonly stream: (request: unknown, options?: unknown) => AsyncIterable<unknown>;
  readonly dispose?: () => void | Promise<void>;
}

export interface EffectAPI {
  readonly Message: {
    readonly make: (input: Record<string, unknown>) => unknown;
    readonly tool: (part: unknown) => unknown;
    readonly system: (text: string) => unknown;
    readonly effort: (input?: Record<string, unknown>) => unknown;
  };
  readonly Media: {
    readonly base64: (data: string, mime: string) => unknown;
  };
  readonly ReasoningEfforts: readonly string[];
  readonly ToolCallPart: {
    readonly make: (input: Record<string, unknown>) => unknown;
  };
  readonly ToolResultPart: {
    readonly make: (input: Record<string, unknown>) => unknown;
  };
  readonly ToolDefinition?: {
    readonly make: (input: Record<string, unknown>) => unknown;
  };
  readonly TextPart: {
    readonly make: (text: string) => unknown;
  };
  readonly SystemPart: {
    readonly make: (text: string, options?: Record<string, unknown>) => unknown;
  };
  /** Effect-first operations are exported together as the named `ai` object. */
  readonly ai?: {
    readonly request: (...args: unknown[]) => unknown;
    readonly generate: (...args: unknown[]) => unknown;
    readonly stream: (...args: unknown[]) => unknown;
    readonly loop: (...args: unknown[]) => unknown;
    readonly collect: (...args: unknown[]) => unknown;
    readonly compact: (...args: unknown[]) => unknown;
    readonly canCompact: (...args: unknown[]) => unknown;
  };
}

export interface Module {
  readonly make: () => Client;
  readonly effect?: EffectAPI;
}

export class LoadError extends Error {
  readonly _tag = "AIRuntime.LoadError";
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AIRuntime.LoadError";
  }
}

export class StreamError extends Error {
  readonly _tag = "AIRuntime.StreamError";
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AIRuntime.StreamError";
  }
}

export interface Interface {
  readonly effect?: EffectAPI;
  readonly stream: (request: unknown, options?: unknown) => Stream.Stream<unknown, StreamError>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/AIRuntime") {}

const loadModule = (): Effect.Effect<Module, LoadError> =>
  Effect.gen(function* () {
    const npm = Npm.make();
    const installed = yield* npm.add("@opencode/ai").pipe(
      Effect.mapError((error) => new LoadError(error.message, { cause: error })),
    );
    const entrypoint = yield* npm.resolve("@opencode/ai", installed.directory).pipe(
      Effect.mapError((error) => new LoadError(error.message, { cause: error })),
    );
    const loaded = yield* Effect.tryPromise({
      try: () => import(pathToFileURL(entrypoint).href) as Promise<{ make?: unknown }>,
      catch: (cause) => new LoadError(
        cause instanceof Error ? cause.message : String(cause),
        { cause },
      ),
    });
    if (typeof loaded.make !== "function")
      return yield* Effect.fail(new LoadError("@opencode/ai does not export make()"));

    const effectEntrypoint = yield* npm.resolve("@opencode/ai/effect", installed.directory).pipe(
      Effect.mapError((error) => new LoadError(error.message, { cause: error })),
    );
    const effectModule = yield* Effect.tryPromise({
      try: () => import(pathToFileURL(effectEntrypoint).href) as Promise<Record<string, unknown>>,
      catch: (cause) => new LoadError(
        cause instanceof Error ? cause.message : String(cause),
        { cause },
      ),
    });
    const valid = (
      value: unknown,
      key: string,
      method: string,
    ): boolean => typeof value === "object" && value !== null &&
      typeof (value as Record<string, unknown>)[key] === "object" &&
      (value as Record<string, unknown>)[key] !== null &&
      typeof ((value as Record<string, unknown>)[key] as Record<string, unknown>)[method] === "function";
    const ai = effectModule.ai;
    const hasEffectClient = typeof ai === "object" && ai !== null &&
      ["request", "generate", "stream", "loop", "collect", "compact", "canCompact"]
        .every((name) => typeof (ai as Record<string, unknown>)[name] === "function");
    if (
      !valid(effectModule, "Message", "make") ||
      !valid(effectModule, "Media", "base64") ||
      !valid(effectModule, "ToolCallPart", "make") ||
      !valid(effectModule, "ToolResultPart", "make") ||
      !valid(effectModule, "TextPart", "make") ||
      !valid(effectModule, "SystemPart", "make") ||
      typeof effectModule.ReasoningEfforts !== "object" ||
      !Array.isArray(effectModule.ReasoningEfforts) ||
      typeof (effectModule.Message as Record<string, unknown>).tool !== "function" ||
      typeof (effectModule.Message as Record<string, unknown>).system !== "function" ||
      typeof (effectModule.Message as Record<string, unknown>).effort !== "function" ||
      !hasEffectClient
    )
      return yield* Effect.fail(new LoadError("@opencode/ai/effect does not expose the required public schema and ai APIs"));
    return { ...(loaded as unknown as Module), effect: effectModule as unknown as EffectAPI };
  });

/** Loads the pinned upstream AI client once per runtime scope and disposes it with that scope. */
export const layer = (options: {
  readonly load?: Effect.Effect<Module, LoadError>;
} = {}): Layer.Layer<Service, LoadError> =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const module = yield* options.load ?? loadModule();
      const client = yield* Effect.acquireRelease(
        Effect.try({
          try: () => module.make(),
          catch: (cause) => new LoadError(
            cause instanceof Error ? cause.message : String(cause),
            { cause },
          ),
        }),
        (value) => Effect.promise(() => Promise.resolve(value.dispose?.())),
      );
      return Service.of({
        effect: module.effect,
        stream: (request, streamOptions) =>
          Stream.fromAsyncIterable(client.stream(request, streamOptions), (cause) =>
            new StreamError(cause instanceof Error ? cause.message : String(cause), { cause }),
          ),
      });
    }),
  );

export * as AIRuntime from "./ai-runtime.js";
