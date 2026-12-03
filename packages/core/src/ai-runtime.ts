/**
 * OpenCode AI client runtime bridge.
 * The provider/model layer supplies LanguageModel objects; this service owns the
 * upstream @opencode/ai Promise client and adapts its async stream to Effect.
 * Upstream package revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { pathToFileURL } from "node:url";
import { Context, Effect, Layer, Stream } from "effect";
import * as Npm from "./npm.js";

export interface Client {
  readonly stream: (request: unknown, options?: unknown) => AsyncIterable<unknown>;
  readonly dispose?: () => void | Promise<void>;
}

export interface Module {
  readonly make: () => Client;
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
    return loaded as unknown as Module;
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
        stream: (request, streamOptions) =>
          Stream.fromAsyncIterable(client.stream(request, streamOptions), (cause) =>
            new StreamError(cause instanceof Error ? cause.message : String(cause), { cause }),
          ),
      });
    }),
  );

export * as AIRuntime from "./ai-runtime.js";
