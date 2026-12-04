import { pathToFileURL } from "node:url";
import { Context, Effect, Layer, Stream } from "effect";
import * as Npm from "./npm.js";

export interface Client {
  readonly stream: (request: unknown, options?: unknown) => AsyncIterable<unknown>;
  readonly dispose?: () => void | Promise<void>;
}

/** Public shape exported as the named `ai` object by `@opencode/ai/effect`. */
export interface EffectAPI {
  readonly request: (...args: unknown[]) => unknown;
  readonly generate: (...args: unknown[]) => unknown;
  readonly text: (...args: unknown[]) => unknown;
  readonly stream: (...args: unknown[]) => unknown;
  readonly loop: (...args: unknown[]) => unknown;
  readonly collect: (...args: unknown[]) => unknown;
  readonly compact: (...args: unknown[]) => unknown;
  readonly canCompact: (...args: unknown[]) => unknown;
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

/**
 * The Effect entrypoint exports one named `ai` object. Keep this boundary
 * explicit: treating Message/Media constructors as top-level exports does not
 * match the upstream package and prevents the real provider runtime loading.
 */
export function readEffectAPI(module: unknown): EffectAPI {
  if (typeof module !== "object" || module === null) {
    throw new LoadError("@opencode/ai/effect did not export a module object");
  }
  const api = (module as Record<string, unknown>).ai;
  if (typeof api !== "object" || api === null) {
    throw new LoadError("@opencode/ai/effect does not export the named ai API");
  }
  const record = api as Record<string, unknown>;
  const required = ["request", "generate", "text", "stream", "loop", "collect", "compact", "canCompact"];
  const missing = required.filter((name) => typeof record[name] !== "function");
  if (missing.length) {
    throw new LoadError(`@opencode/ai/effect ai API is missing: ${missing.join(", ")}`);
  }
  return api as EffectAPI;
}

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
    const effect = yield* Effect.try({
      try: () => readEffectAPI(effectModule),
      catch: (cause) => cause instanceof LoadError
        ? cause
        : new LoadError(cause instanceof Error ? cause.message : String(cause), { cause }),
    });
    return { ...(loaded as unknown as Module), effect };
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
