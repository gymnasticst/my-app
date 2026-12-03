/**
 * Adapted from OpenCode packages/core/src/session/runner/model.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Ports session model selection precedence and typed missing/unavailable errors.
 * Provider route construction and plugin model-resolution hooks remain separate
 * runtime integration work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Schema } from "effect";
import { Model } from "../../../../schema/src/model.js";
import { Provider } from "../../../../schema/src/provider.js";
import { Session } from "../../../../schema/src/session.js";
import type * as AgentDomain from "../../agent.js";
import type * as ModelDomain from "../../model.js";

export class ModelNotSelectedError extends Schema.TaggedError<ModelNotSelectedError>()(
  "SessionRunnerModel.ModelNotSelectedError",
  { sessionID: Session.ID },
) {
  override get message() {
    return `No model is available for session ${this.sessionID}`;
  }
}

export class ModelUnavailableError extends Schema.TaggedError<ModelUnavailableError>()(
  "SessionRunnerModel.ModelUnavailableError",
  { providerID: Provider.ID, modelID: Model.ID },
) {
  override get message() {
    return `Model unavailable: ${this.providerID}/${this.modelID}`;
  }
}

export type Error = ModelNotSelectedError | ModelUnavailableError;

export interface Selected {
  readonly info: Model.Info;
  readonly variant: Model.VariantID | undefined;
}

export interface Interface {
  readonly select: (session: Session.Info) => Effect.Effect<Selected, Error>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/SessionRunnerModel") {}

export const make = (dependencies: {
  readonly agents: Pick<AgentDomain.Interface, "select">;
  readonly models: Pick<ModelDomain.Interface, "available" | "default">;
}): Interface => {
  const find = (ref: Model.Ref) =>
    dependencies.models.available().pipe(
      Effect.map((models) => {
        const info = models.find((model) => model.providerID === ref.providerID && model.id === ref.id);
        return info ? { info, variant: ref.variant } satisfies Selected : undefined;
      }),
    );

  const select: Interface["select"] = (session) =>
    Effect.gen(function* () {
      if (session.model) {
        const selected = yield* find(session.model);
        if (selected) return selected;
        return yield* new ModelUnavailableError({
          providerID: session.model.providerID,
          modelID: session.model.id,
        });
      }

      const agent = yield* dependencies.agents.select(session.agent);
      const preferred = agent.info?.model ? yield* find(agent.info.model) : undefined;
      if (preferred) return preferred;

      const fallback = yield* dependencies.models.default();
      if (fallback) return { info: fallback, variant: undefined };
      return yield* new ModelNotSelectedError({ sessionID: session.id });
    });

  return { select };
};
