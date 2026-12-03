/**
 * Adapted from OpenCode packages/core/src/model-resolver.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * This slice ports request-local variant overlays and unavailable-variant errors.
 * Provider package loading, credentials and LanguageModel construction remain
 * separate runtime integration work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Effect, Schema, Struct } from "effect";
import { Model as ModelSchema } from "../../schema/src/model.js";
import { Provider as ProviderSchema } from "../../schema/src/provider.js";
import * as Model from "./model.js";
import * as Provider from "./provider.js";

export class VariantUnavailableError extends Schema.TaggedError<VariantUnavailableError>()(
  "SessionRunnerModel.VariantUnavailableError",
  {
    providerID: Provider.ID,
    modelID: Model.ID,
    variant: Model.VariantID,
  },
) {
  override get message() {
    return `Variant unavailable for ${this.providerID}/${this.modelID}: ${this.variant}`;
  }
}

/** Apply request-local variant overlays without mutating the committed model catalog. */
export const withVariant = (
  model: Model.Info,
  variantID: Model.VariantID | undefined,
): Effect.Effect<Model.Info, VariantUnavailableError> => {
  const id = variantID === "default" ? undefined : variantID;
  const variant = model.variants.find((item) => item.id === id);
  if (!variant && id !== undefined) {
    return Effect.fail(new VariantUnavailableError({
      providerID: model.providerID,
      modelID: model.id,
      variant: id,
    }));
  }
  if (!variant) return Effect.succeed(model);

  // A variant can alter request settings but never the model's prompt-cache policy.
  const settings = variant.settings
    ? Provider.modelSettings(Struct.omit(variant.settings, ["cache"]) as ProviderSchema.Settings)
    : undefined;
  return Effect.succeed({
    ...model,
    settings: Provider.mergeOverlay(model.settings, settings) as Model.Info["settings"],
    headers: Provider.mergeHeaders(model.headers, variant.headers),
    body: Provider.mergeOverlay(model.body, variant.body),
  });
};

export * as ModelResolver from "./model-resolver.js";
