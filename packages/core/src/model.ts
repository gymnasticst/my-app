/**
 * Adapted from OpenCode packages/core/src/model.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports the provider-backed model catalog, transform API, inherited
 * provider/model overlays, availability filtering and default/small selection.
 * Integration-aware provider activation and runtime LanguageModel construction
 * are separate layers and are not claimed as implemented here.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Stream, Types } from "effect";
import { Model as ModelSchema } from "../../schema/src/model.js";
import { Provider as ProviderSchema } from "../../schema/src/provider.js";
import * as Bus from "./bus.js";
import * as Provider from "./provider.js";
import * as State from "./state.js";

export const ID = ModelSchema.ID;
export type ID = ModelSchema.ID;
export const VariantID = ModelSchema.VariantID;
export type VariantID = ModelSchema.VariantID;
export const Family = ModelSchema.Family;
export type Family = ModelSchema.Family;
export const ReasoningField = ModelSchema.ReasoningField;
export type ReasoningField = ModelSchema.ReasoningField;
export const Compatibility = ModelSchema.Compatibility;
export type Compatibility = ModelSchema.Compatibility;
export const Capabilities = ModelSchema.Capabilities;
export type Capabilities = ModelSchema.Capabilities;
export const Cost = ModelSchema.Cost;
export const Type = ModelSchema.Type;
export type Type = ModelSchema.Type;
export const Ref = ModelSchema.Ref;
export type Ref = ModelSchema.Ref;
export const Info = ModelSchema.Info;
export type Info = ModelSchema.Info;
export type MutableInfo = Types.DeepMutable<Info>;
export const Event = ModelSchema.Event;

export const mergeCapabilities = (config: Partial<Capabilities>, base: Capabilities | undefined): Capabilities => {
  const fallback = base ?? Capabilities.default();
  return {
    tools: config.tools ?? fallback.tools,
    freeform: (config.freeform ?? base?.freeform)?.slice(),
    input: [...(config.input ?? fallback.input)],
    output: [...(config.output ?? fallback.output)],
    temperature: config.temperature ?? base?.temperature,
  };
};

export interface Editor {
  readonly list: (providerID?: Provider.ID) => readonly MutableInfo[];
  readonly get: (providerID: Provider.ID, modelID: ID) => MutableInfo | undefined;
  readonly update: (providerID: Provider.ID, modelID: ID, update: (model: MutableInfo) => void) => void;
  readonly remove: (providerID: Provider.ID, modelID: ID) => void;
  readonly default: {
    readonly get: () => { readonly providerID: Provider.ID; readonly modelID: ID } | undefined;
    readonly set: (providerID: Provider.ID, modelID: ID) => void;
  };
  readonly provider: {
    readonly list: () => readonly Provider.Definition[];
    readonly get: (providerID: Provider.ID) => Provider.Definition | undefined;
  };
}

export interface Interface extends State.Transformable<Editor> {
  readonly get: (providerID: Provider.ID, modelID: ID) => Effect.Effect<Info | undefined>;
  readonly all: () => Effect.Effect<readonly Info[]>;
  readonly available: (types?: readonly ModelSchema.Type[]) => Effect.Effect<readonly Info[]>;
  readonly default: () => Effect.Effect<Info | undefined>;
  readonly small: (providerID: Provider.ID) => Effect.Effect<Info | undefined>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Model") {}

type Data = {
  models: Map<Provider.ID, ReadonlyMap<ID, Info>>;
  defaultModel?: { providerID: Provider.ID; modelID: ID };
};

type ReadResult = {
  readonly data: Data;
  readonly all: readonly Info[];
  readonly available: readonly Info[];
  readonly other: ReadonlyMap<ModelSchema.Type, readonly Info[]>;
  readonly byProvider: ReadonlyMap<Provider.ID, ReadonlyMap<ID, Info>>;
};

const freeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
    Object.freeze(value);
  }
  return value;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeRecord = (
  base: Readonly<Record<string, unknown>> | undefined,
  overlay: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined => {
  if (base === undefined) return overlay ? { ...overlay } : undefined;
  if (overlay === undefined) return { ...base };
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    if (value === undefined) continue;
    result[key] = isRecord(result[key]) && isRecord(value)
      ? mergeRecord(result[key] as Record<string, unknown>, value)
      : value;
  }
  return result;
};

const mergeHeaders = (
  base: Readonly<Record<string, string>> | undefined,
  overlay: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined => {
  if (base === undefined) return overlay ? { ...overlay } : undefined;
  if (overlay === undefined) return { ...base };
  const result = new Map<string, [string, string]>();
  for (const entry of [...Object.entries(base), ...Object.entries(overlay)]) result.set(entry[0].toLowerCase(), entry);
  return Object.fromEntries(result.values());
};

const inheritedModelSettings = (settings: ProviderSchema.Settings | undefined) => {
  if (!settings) return undefined;
  const { compaction, cache, encoding } = settings;
  return {
    ...(compaction === undefined ? {} : { compaction }),
    ...(cache === undefined ? {} : { cache }),
    ...(encoding === undefined ? {} : { encoding }),
  };
};

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const providers = yield* Provider.Service;
    const bus = yield* Bus.Service;
    let input: Provider.Snapshot | undefined;
    const state = State.create<Data, Editor>({
      name: "model",
      initial: () => ({
        models: new Map(
          Array.from(input?.records ?? []).map(([id, definition]) => [id, definition.models]),
        ),
      }),
      editor: (data) => {
        const writable = (providerID: Provider.ID) => {
          const current = data.models.get(providerID);
          if (!current) return undefined;
          const copy = new Map(current);
          data.models.set(providerID, copy);
          return copy;
        };
        const draft = (providerID: Provider.ID, modelID: ID) => {
          const models = writable(providerID);
          const current = models?.get(modelID);
          if (!models || !current) return undefined;
          const copy = structuredClone(current) as MutableInfo;
          models.set(modelID, copy);
          return copy;
        };
        return {
          list: (providerID) => {
            const ids = providerID === undefined ? Array.from(data.models.keys()) : [providerID];
            return ids.flatMap((id) => Array.from(data.models.get(id)?.values() ?? []).map((model) => model as MutableInfo));
          },
          get: (providerID, modelID) => data.models.get(providerID)?.get(modelID) as MutableInfo | undefined,
          update: (providerID, modelID, update) => {
            const models = writable(providerID);
            if (!models) return;
            const current = models.get(modelID);
            const model = (current ? structuredClone(current) : Info.default(providerID, modelID)) as MutableInfo;
            update(model);
            model.id = modelID;
            model.providerID = providerID;
            models.set(modelID, model);
          },
          remove: (providerID, modelID) => {
            writable(providerID)?.delete(modelID);
          },
          default: {
            get: () => data.defaultModel,
            set: (providerID, modelID) => {
              data.defaultModel = { providerID, modelID };
            },
          },
          provider: {
            list: () => Array.from(input?.records.values() ?? []),
            get: (providerID) => input?.records.get(providerID),
          },
        };
      },
      notify: State.changes(
        (data) => ({
          models: Array.from(data.models, ([providerID, models]) => [
            providerID,
            Array.from(models.values()),
          ]),
          defaultModel: data.defaultModel,
        }),
        () => bus.publish(ModelSchema.Event.Updated, {}).pipe(Effect.asVoid),
      ),
    });

    const merged = new WeakMap<Info, { readonly provider: Provider.Info | undefined; readonly model: Info }>();
    const read = Effect.fn("ModelCatalog.snapshot")(function* () {
      while (true) {
        const current = yield* providers.snapshot();
        if (input !== current) {
          input = current;
          state.invalidate();
        }
        const data = state.get();
        const byProvider = new Map<Provider.ID, ReadonlyMap<ID, Info>>();
        const other = new Map<ModelSchema.Type, Info[]>();
        for (const [providerID, models] of data.models) {
          const provider = current.records.get(providerID)?.provider;
          if (provider?.activation === "disabled") continue;
          const catalog = new Map<ID, Info>();
          for (const [modelID, model] of models) {
            const previous = merged.get(model);
            const value = previous && previous.provider === provider ? previous.model : freeze({
              ...model,
              ...(provider?.canonical === undefined ? {} : { canonical: provider.canonical }),
              package: model.package ?? provider?.package,
              compatibility: provider?.compatibility === undefined
                ? model.compatibility
                : { ...provider.compatibility, ...model.compatibility },
              settings: mergeRecord(inheritedModelSettings(provider?.settings), model.settings) as Info["settings"],
              headers: mergeHeaders(provider?.headers, model.headers),
              body: mergeRecord(provider?.body, model.body),
            } satisfies Info);
            if (!previous || previous.provider !== provider) merged.set(model, { provider, model: value });
            const type = value.type ?? "chat";
            if (type !== "chat") {
              if (value.enabled) other.set(type, [...(other.get(type) ?? []), value]);
              continue;
            }
            catalog.set(modelID, value);
          }
          byProvider.set(providerID, catalog);
        }
        const all = Array.from(byProvider.values()).flatMap((models) => Array.from(models.values()))
          .sort((left, right) => right.time.released - left.time.released);
        const available = all.filter((model) => model.enabled);
        if (current !== (yield* providers.snapshot())) continue;
        return freeze({ data, all, available, other, byProvider });
      }
    });

    const prepare = providers.snapshot().pipe(
      Effect.tap((current) => Effect.sync(() => {
        if (input === current) return;
        input = current;
        state.invalidate();
      })),
    );
    const reload = () => prepare.pipe(Effect.andThen(state.reload()));
    yield* bus.subscribe(Provider.Event.Updated).pipe(
      Stream.runForEach(() => reload()),
      Effect.forkScoped({ startImmediately: true }),
    );

    return Service.of({
      transform: (update) => prepare.pipe(Effect.andThen(state.transform(update))),
      reload,
      get: (providerID, modelID) => read().pipe(Effect.map((value) => value.byProvider.get(providerID)?.get(modelID))),
      all: () => read().pipe(Effect.map((value) => value.all)),
      available: (types) => read().pipe(Effect.map((value) => {
        if (!types?.length) return value.available;
        return [...new Set(types)].flatMap((type) =>
          type === "chat" ? value.available : (value.other.get(type) ?? []),
        );
      })),
      default: () => read().pipe(Effect.map((value) => {
        const requested = value.data.defaultModel;
        const selected = requested && value.byProvider.get(requested.providerID)?.get(requested.modelID);
        return selected?.enabled ? selected : value.available.find(supportsText);
      })),
      small: (providerID) => read().pipe(Effect.map((value) => {
        const models = value.available.filter((model) =>
          model.providerID === providerID &&
          model.status === "active" &&
          model.capabilities.input.some((item) => item.startsWith("text")) &&
          model.capabilities.output.some((item) => item.startsWith("text")),
        );
        return ["gpt-luna", "gemini-flash-lite", "gemini-flash", "claude-haiku"]
          .map((family) => models.find((model) => model.family === family))
          .find((model) => model !== undefined);
      })),
    });
  }),
);

export const live = Layer.provideMerge(layer, Layer.provideMerge(Provider.catalog, Bus.layer()));

export function supportsText(model: Pick<Info, "capabilities">) {
  return (
    (model.capabilities.input.length === 0 || model.capabilities.input.some((item) => item.startsWith("text"))) &&
    (model.capabilities.output.length === 0 || model.capabilities.output.some((item) => item.startsWith("text")))
  );
}

export function parse(input: string): { readonly providerID: Provider.ID; readonly modelID: ID } {
  const index = input.indexOf("/");
  return {
    providerID: Provider.ID.make(index === -1 ? input : input.slice(0, index)),
    modelID: ID.make(index === -1 ? "" : input.slice(index + 1)),
  };
}

export * as Model from "./model.js";
