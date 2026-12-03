/**
 * Adapted from OpenCode packages/core/src/provider.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports the immutable provider/model catalog state and scoped transforms.
 * Credential activation, integration discovery and provider-package loading are
 * separate runtime layers and are not claimed as implemented here.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, Types } from "effect";
import { Model } from "../../schema/src/model.js";
import { Provider as ProviderSchema } from "../../schema/src/provider.js";
import * as Bus from "./bus.js";
import * as State from "./state.js";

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
