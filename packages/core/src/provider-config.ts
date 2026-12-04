/**
 * Applies OpenCode provider/model configuration documents to the live catalogs.
 * Adapted from packages/core/src/config/plugin/provider.ts at revision
 * 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This module is the config-to-runtime boundary; file discovery and watch/reload
 * remain owned by the application config runtime.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Effect } from "effect";
import { Config as ConfigSchema } from "../../schema/src/config.js";
import { Money } from "../../schema/src/money.js";
import * as Model from "./model.js";
import * as Provider from "./provider.js";
import * as IntegrationRuntime from "./integration-runtime.js";

export type Input = Pick<ConfigSchema.Info, "providers" | "model">;

/** Apply validated provider/model configuration before the resolver serves requests. */
export const apply = (input: Input) =>
  Effect.gen(function* () {
    const providers = yield* Provider.Service;
    const models = yield* Model.Service;
    const integrations = yield* IntegrationRuntime.Service;
    const entries = Object.entries(input.providers ?? {});

    for (const [rawID, config] of entries) {
      const integrationID = IntegrationRuntime.ID.make(rawID);
      const existing = yield* integrations.get(integrationID);
      const methods = mergeIntegrationMethods(existing?.methods ?? [], [
        { type: "key", label: "Manually enter API Key" },
        ...(config.env === undefined ? [] : [{ type: "env" as const, names: [...config.env] }]),
      ]);
      yield* integrations.register({
        id: integrationID,
        name: config.name ?? existing?.name ?? rawID,
        ...(existing?.metadata === undefined ? {} : { metadata: existing.metadata }),
        methods,
      });
    }

    yield* providers.transform((editor) => {
      for (const [rawID, config] of entries) {
        const id = Provider.ID.make(rawID);
        const current = editor.get(id);
        const source = editor.get(config.canonical ?? current?.provider.canonical ?? id);
        const changed = config.canonical !== undefined && config.canonical !== current?.provider.canonical;

        editor.update(id, (provider) => {
          if (changed && source && source.provider !== provider) {
            Object.assign(provider, structuredClone(source.provider), {
              id: provider.id,
              integrationID: provider.integrationID,
            });
          }
          provider.integrationID = IntegrationRuntime.ID.make(rawID);
          provider.activation = "enabled";
          if (config.canonical !== undefined) provider.canonical = config.canonical;
          if (config.name) provider.name = config.name;
          if (config.package !== undefined) provider.package = config.package;
          if (config.compatibility !== undefined)
            provider.compatibility = { ...provider.compatibility, ...config.compatibility };
          if (config.settings !== undefined)
            provider.settings = Provider.mergeOverlay(provider.settings, config.settings);
          if (config.headers !== undefined)
            provider.headers = Provider.mergeHeaders(provider.headers, config.headers);
          if (config.body !== undefined)
            provider.body = Provider.mergeOverlay(provider.body, config.body);
        });

        for (const [rawModelID, modelConfig] of Object.entries(config.models ?? {})) {
          const modelID = Model.ID.make(rawModelID);
          const base = source?.models.get(modelConfig.modelID ?? modelID) ?? source?.models.get(modelID);
          editor.models.update(id, modelID, (model) => {
            if (base) Object.assign(model, structuredClone(base));
            model.id = modelID;
            model.providerID = id;
            if (config.package !== undefined) model.package = undefined;
            overlayModel(model, modelConfig);
          });
        }
      }
    });

    // Prime the provider-backed model snapshot before applying model overrides/default selection.
    yield* models.all();
    yield* models.transform((editor) => {
      for (const [rawID, config] of entries) {
        const id = Provider.ID.make(rawID);
        for (const [rawModelID, modelConfig] of Object.entries(config.models ?? {})) {
          const modelID = Model.ID.make(rawModelID);
          editor.update(id, modelID, (model) => {
            overlayModel(model, modelConfig);
          });
        }
      }
      if (input.model !== undefined)
        editor.default.set(input.model.providerID, input.model.model);
    });
  });

const overlayModel = (
  model: Model.MutableInfo,
  config: NonNullable<NonNullable<Input["providers"]>[string]["models"]>[string],
) => {
  if (config.type !== undefined) model.type = config.type;
  if (config.family !== undefined) model.family = config.family;
  if (config.name) model.name = config.name;
  if (config.modelID !== undefined) model.modelID = config.modelID;
  if (config.releaseDate !== undefined) model.time = { released: Date.parse(config.releaseDate) };
  if (config.compatibility !== undefined)
    model.compatibility = { ...model.compatibility, ...config.compatibility };
  if (config.package !== undefined) model.package = config.package;
  if (config.settings !== undefined)
    model.settings = Provider.mergeOverlay(model.settings, config.settings) as Model.MutableInfo["settings"];
  if (config.headers !== undefined)
    model.headers = Provider.mergeHeaders(model.headers, config.headers);
  if (config.body !== undefined)
    model.body = Provider.mergeOverlay(model.body, config.body);
  if (config.capabilities !== undefined) {
    const capabilities = Model.mergeCapabilities(config.capabilities, model.capabilities);
    model.capabilities = {
      ...capabilities,
      input: [...capabilities.input],
      output: [...capabilities.output],
      freeform: capabilities.freeform === undefined ? undefined : [...capabilities.freeform],
    };
  }
  if (config.limit !== undefined) model.limit = { ...model.limit, ...config.limit };
  if (config.variants !== undefined) {
    model.variants ??= [];
    for (const variant of config.variants) {
      let existing = model.variants.find((item) => item.id === variant.id);
      if (!existing) {
        existing = { id: Model.VariantID.make(variant.id) };
        model.variants.push(existing);
      }
      if (variant.settings !== undefined)
        existing.settings = Provider.mergeOverlay(existing.settings, variant.settings) as typeof existing.settings;
      if (variant.headers !== undefined)
        existing.headers = Provider.mergeHeaders(existing.headers, variant.headers);
      if (variant.body !== undefined)
        existing.body = Provider.mergeOverlay(existing.body, variant.body);
    }
  }
  if (config.cost !== undefined) {
    model.cost = (Array.isArray(config.cost) ? config.cost : [config.cost]).map((cost) => ({
      tier: cost.tier && { ...cost.tier },
      input: cost.input,
      output: cost.output,
      cache: {
        read: cost.cache?.read ?? Money.USDPerMillionTokens.zero,
        write: cost.cache?.write ?? Money.USDPerMillionTokens.zero,
      },
    }));
  }
  if (config.disabled !== undefined) model.enabled = !config.disabled;
};


/** Merge config-provided connection methods without discarding methods registered by provider plugins. */
export function mergeIntegrationMethods(
  current: readonly IntegrationRuntime.Method[],
  additions: readonly IntegrationRuntime.Method[],
): IntegrationRuntime.Method[] {
  const result = new Map<string, IntegrationRuntime.Method>();
  const key = (method: IntegrationRuntime.Method) =>
    method.type === "key" || method.type === "env" ? method.type : `${method.type}:${method.id}`;

  for (const method of current) result.set(key(method), method);
  for (const method of additions) {
    const id = key(method);
    const previous = result.get(id);
    if (method.type === "env" && previous?.type === "env") {
      result.set(id, { ...previous, names: [...new Set([...previous.names, ...method.names])] });
    } else if (!previous) {
      result.set(id, method);
    }
  }
  return [...result.values()];
}
