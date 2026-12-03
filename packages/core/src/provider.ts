/**
 * Adapted from OpenCode packages/core/src/provider.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports the immutable provider/model catalog state and scoped transforms.
 * Credential activation, integration discovery and provider-package loading are
 * separate runtime layers and are not claimed as implemented here.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Option, Schema, Struct, Types } from "effect";
import { Model } from "../../schema/src/model.js";
import { Provider as ProviderSchema } from "../../schema/src/provider.js";
import * as Bus from "./bus.js";
import * as State from "./state.js";
import { packageName } from "./aisdk-native.js";
import { pathToFileURL } from "node:url";
import * as Npm from "./npm.js";

export const ID = ProviderSchema.ID;
export type ID = ProviderSchema.ID;
export const Info = ProviderSchema.Info;
export type Info = ProviderSchema.Info;
export const Event = ProviderSchema.Event;

export type MutableInfo = Types.DeepMutable<Info>;

export type Definition = {
  readonly provider: Info;
  readonly models: ReadonlyMap<Model.ID, Model.Info>;
};

export interface Editor {
  readonly list: () => readonly Definition[];
  readonly get: (providerID: ID) => Definition | undefined;
  readonly add: (definition: {
    readonly info: Info;
    readonly models: readonly Model.Info[];
  }) => void;
  readonly update: (providerID: ID, update: (provider: MutableInfo) => void) => void;
  readonly remove: (providerID: ID) => void;
  readonly models: {
    readonly set: (providerID: ID, models: readonly Model.Info[]) => void;
    readonly update: (
      providerID: ID,
      modelID: Model.ID,
      update: (model: Types.DeepMutable<Model.Info>) => void,
    ) => void;
    readonly remove: (providerID: ID, modelID: Model.ID) => void;
  };
}

export interface Snapshot {
  readonly records: ReadonlyMap<ID, Definition>;
  readonly providers: readonly Info[];
}

export interface Interface extends State.Transformable<Editor> {
  readonly get: (providerID: ID) => Effect.Effect<Info | undefined>;
  readonly all: () => Effect.Effect<readonly Info[]>;
  readonly snapshot: () => Effect.Effect<Snapshot>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Provider") {}

const freeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
    Object.freeze(value);
  }
  return value;
};

const modelIndex = (providerID: ID, models: readonly Model.Info[]) =>
  new Map(models.map((model) => [
    model.id,
    freeze(model.providerID === providerID ? structuredClone(model) : { ...structuredClone(model), providerID }),
  ]));

type Json = Schema.Schema.Type<typeof Schema.Json>;
const JsonRecord = Schema.Record(Schema.String, Schema.Json);
const decodeJsonRecord = Schema.decodeUnknownSync(JsonRecord);

export function mergeOverlay(
  base: Readonly<Record<string, unknown>> | undefined,
  overlay: Readonly<Record<string, unknown>> | undefined,
): Record<string, Json> | undefined {
  if (base === undefined) return overlay && decodeJsonRecord({ ...overlay });
  if (overlay === undefined) return decodeJsonRecord({ ...base });
  return decodeJsonRecord(mergeRecord(base, overlay));
}

function mergeRecord(
  base: Readonly<Record<string, unknown>>,
  overlay: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    new Set([...Object.keys(base), ...Object.keys(overlay)]).values().map((key): [string, unknown] => {
      const left = base[key];
      const right = overlay[key];
      if (right === undefined) return [key, left];
      if (isRecord(left) && isRecord(right)) return [key, mergeRecord(left, right)];
      return [key, right];
    }),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function mergeHeaders(
  base: Readonly<Record<string, string>> | undefined,
  overlay: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined {
  if (base === undefined) return overlay && { ...overlay };
  if (overlay === undefined) return { ...base };
  return Object.fromEntries(
    [...Object.entries(base), ...Object.entries(overlay)]
      .reduce((result, entry) => {
        result.set(entry[0].toLowerCase(), entry);
        return result;
      }, new Map<string, [string, string]>())
      .values(),
  );
}

const settingsKeys = Struct.keys(ProviderSchema.Settings.schema.fields);
const providerOnlyKeys = settingsKeys.filter((key) => !(key in Model.Settings.schema.fields));

/** Settings a model inherits from its provider. */
export function modelSettings(settings: ProviderSchema.Settings | undefined) {
  return settings && Struct.omit(settings, providerOnlyKeys);
}

/** Provider-package options: every setting key Core itself interprets is removed. */
export function nativeSettings(settings: ProviderSchema.Settings) {
  return Struct.omit(settings, settingsKeys);
}

const HttpTimeout = Schema.Union([Schema.Finite, Schema.Literal(false)]);
const decodeTimeout = Schema.decodeUnknownOption(HttpTimeout);

/** Applied to headerTimeout when the provider leaves it unset or invalid. */
export const DEFAULT_TIMEOUT_MS = 300_000;
/** Gemini and DeepSeek can spend minutes before sending response headers. */
export const LONG_HEADER_TIMEOUT_MS = 600_000;
/** Some providers may stream no data for several minutes while reasoning. */
export const DEFAULT_CHUNK_TIMEOUT_MS = 900_000;

export function timeout(value: unknown) {
  return Option.getOrUndefined(decodeTimeout(value));
}

export function timeouts(settings: Readonly<Record<string, unknown>>, family?: string) {
  return {
    timeout: timeout(settings.timeout),
    headerTimeout:
      timeout(settings.headerTimeout) ??
      (["gemini", "deepseek"].some((prefix) => family?.startsWith(prefix))
        ? LONG_HEADER_TIMEOUT_MS
        : DEFAULT_TIMEOUT_MS),
    chunkTimeout: timeout(settings.chunkTimeout) ?? DEFAULT_CHUNK_TIMEOUT_MS,
  };
}

const decodeEncoding = Schema.decodeUnknownOption(ProviderSchema.Encoding);

/** Request body encoding from provider/model settings; invalid values are ignored. */
export function encoding(settings: Readonly<Record<string, unknown>>) {
  return Option.getOrUndefined(decodeEncoding(settings.encoding));
}

const decodeTls = Schema.decodeUnknownOption(ProviderSchema.Tls);

/** Client certificate configuration; incomplete certificates are ignored. */
export function tls(settings: Readonly<Record<string, unknown>>) {
  const value = Option.getOrUndefined(decodeTls(settings.tls));
  return value?.cert && value.key ? value : undefined;
}

export const catalog = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service;
    const state = State.create<Map<ID, { provider: MutableInfo; models: ReadonlyMap<Model.ID, Model.Info> }>, Editor>({
      name: "provider",
      initial: () => new Map(),
      editor: (records) => {
        const entry = (id: ID) => {
          let record = records.get(id);
          if (!record) {
            record = { provider: ProviderSchema.Info.empty(id) as MutableInfo, models: new Map() };
            records.set(id, record);
          }
          return record;
        };
        const writableModels = (id: ID) => {
          const record = entry(id);
          if (!(record.models instanceof Map)) record.models = new Map(record.models);
          return record.models as Map<Model.ID, Model.Info>;
        };
        return {
          list: () => Array.from(records.values(), (record) => ({
            provider: record.provider,
            models: record.models,
          })),
          get: (id) => records.get(id),
          add: ({ info, models }) => {
            records.set(info.id, {
              provider: structuredClone(info) as MutableInfo,
              models: modelIndex(info.id, models),
            });
          },
          update: (id, update) => {
            const record = entry(id);
            update(record.provider);
            record.provider.id = id;
          },
          remove: (id) => {
            records.delete(id);
          },
          models: {
            set: (id, models) => {
              entry(id).models = modelIndex(id, models);
            },
            update: (providerID, modelID, update) => {
              const current = writableModels(providerID).get(modelID);
              const model = (current ? structuredClone(current) : Model.Info.default(providerID, modelID)) as Types.DeepMutable<Model.Info>;
              update(model);
              model.id = modelID;
              model.providerID = providerID;
              writableModels(providerID).set(modelID, freeze(model));
            },
            remove: (providerID, modelID) => {
              if (records.has(providerID)) writableModels(providerID).delete(modelID);
            },
          },
        };
      },
      notify: State.changes(
        (records) => Array.from(records.values(), (record) => ({
          provider: record.provider,
          models: Array.from(record.models.values()),
        })),
        () => bus.publish(ProviderSchema.Event.Updated, {}).pipe(Effect.asVoid),
      ),
    });

    let cachedSnapshot: { readonly revision: number; readonly value: Snapshot } | undefined;
    const snapshot: Interface["snapshot"] = () => Effect.sync(() => {
      const revision = state.revision();
      if (cachedSnapshot?.revision === revision) return cachedSnapshot.value;
      const records = new Map<ID, Definition>();
      for (const [id, record] of state.get()) {
        records.set(id, freeze({
          provider: structuredClone(record.provider),
          models: new Map(record.models),
        }));
      }
      const value = freeze({
        records,
        providers: Array.from(records.values(), (record) => record.provider),
      });
      cachedSnapshot = { revision, value };
      return value;
    });

    return Service.of({
      transform: state.transform,
      reload: state.reload,
      get: (id) => Effect.sync(() => {
        const provider = state.get().get(id)?.provider;
        return provider ? freeze(structuredClone(provider)) : undefined;
      }),
      all: () => Effect.sync(() => Array.from(state.get().values(), (record) => freeze(structuredClone(record.provider)))),
      snapshot,
    });
  }),
);

export const live = Layer.provide(catalog, Bus.layer());


export interface ProviderPackage {
  readonly model: (modelID: string, settings?: Readonly<Record<string, unknown>>) => unknown;
}

export class LoadError extends Schema.TaggedError<LoadError>()(
  "Provider.LoadError",
  { package: Schema.String, reason: Schema.String },
) {
  override get message() {
    return `Provider package ${this.package} could not be loaded: ${this.reason}`;
  }
}

const isModuleRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Loads a provider package already resolvable by Node; package installation is handled by the NPM runtime layer. */
export const loadPackage = Effect.fn("Provider.loadPackage")(function* (
  input: string,
  load?: (specifier: string) => Promise<unknown>,
) {
  const specifier = packageName(input) ?? input;
  let module: unknown;
  if (load) {
    module = yield* Effect.tryPromise({
      try: () => load(specifier),
      catch: (cause) => new LoadError({
        package: specifier,
        reason: cause instanceof Error ? cause.message : String(cause),
      }),
    });
  } else {
    const resolved = yield* Effect.sync(() => {
      try {
        return specifier.startsWith("file://") || specifier.startsWith("data:")
          ? specifier
          : import.meta.resolve(specifier);
      } catch {
        return undefined;
      }
    });
    if (resolved) {
      module = yield* Effect.tryPromise({
        try: () => import(resolved),
        catch: (cause) => new LoadError({
          package: specifier,
          reason: cause instanceof Error ? cause.message : String(cause),
        }),
      });
    } else {
      const npm = Npm.make();
      const installed = yield* npm.add(specifier).pipe(
        Effect.mapError((cause) => new LoadError({ package: specifier, reason: cause.message })),
      );
      const entrypoint = yield* npm.resolve(specifier, installed.directory).pipe(
        Effect.mapError((cause) => new LoadError({ package: specifier, reason: cause.message })),
      );
      module = yield* Effect.tryPromise({
        try: () => import(pathToFileURL(entrypoint).href),
        catch: (cause) => new LoadError({
          package: specifier,
          reason: cause instanceof Error ? cause.message : String(cause),
        }),
      });
    }
  }
  if (!isModuleRecord(module) || typeof module.model !== "function")
    return yield* new LoadError({ package: specifier, reason: "missing_model_export" });
  return module as unknown as ProviderPackage;
});

export { AISDK_PREFIX, aisdk, isAISDK, packageName, native, builtinPackages } from "./aisdk-native.js";
