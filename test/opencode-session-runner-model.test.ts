import assert from "node:assert/strict";
import test from "node:test";
import { Cause, Effect, Schema } from "effect";
import { Agent as AgentSchema } from "../packages/schema/src/agent.js";
import { Model as ModelSchema } from "../packages/schema/src/model.js";
import { Provider as ProviderSchema } from "../packages/schema/src/provider.js";
import { Session } from "../packages/schema/src/session.js";
import * as Agent from "../packages/core/src/agent.js";
import * as Model from "../packages/core/src/model.js";
import * as SessionRunnerModel from "../packages/core/src/session/runner/model.js";

const agentID = Agent.ID.make("build");

function session(id: string, options: { agent?: Agent.ID; model?: ModelSchema.Ref } = {}): Session.Info {
  return Schema.decodeUnknownSync(Session.Info)({
    id: Session.ID.make(id),
    projectID: "global",
    ...(options.agent ? { agent: options.agent } : {}),
    ...(options.model ? { model: options.model } : {}),
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: Date.now(), updated: Date.now() },
    location: { directory: "/tmp/codeagent-session-runner-model" },
    title: "Runner model fixture",
  });
}

function dependencies(input: {
  readonly agent?: AgentSchema.Info;
  readonly models?: readonly Model.Info[];
  readonly fallback?: Model.Info;
}) {
  return {
    agents: {
      select: (id?: Agent.ID) => Effect.succeed({ id: id ?? agentID, info: input.agent }),
    } as Pick<Agent.Interface, "select">,
    models: {
      available: () => Effect.succeed((input.models ?? []).filter((model) => model.enabled)),
      default: () => Effect.succeed(input.fallback),
    } as Pick<Model.Interface, "available" | "default">,
  };
}

test("explicit session model wins and preserves its selected variant", async () => {
  const sessionProvider = ProviderSchema.ID.make("openai");
  const agentProvider = ProviderSchema.ID.make("anthropic");
  const sessionModel = ModelSchema.Ref.make({
    providerID: sessionProvider,
    id: Model.ID.make("session-model"),
    variant: Model.VariantID.make("fast"),
  });
  const model = ModelSchema.Info.default(sessionProvider, sessionModel.id);
  const preferred = ModelSchema.Info.default(agentProvider, Model.ID.make("agent-model"));
  const agent = { ...AgentSchema.Info.default(agentID), model: { providerID: preferred.providerID, id: preferred.id } };
  const selector = SessionRunnerModel.make(dependencies({ agent, models: [model, preferred], fallback: preferred }));

  const selected = await Effect.runPromise(selector.select(session("ses_model_explicit", { agent: agentID, model: sessionModel })));
  assert.equal(selected.info.id, model.id);
  assert.equal(selected.variant, Model.VariantID.make("fast"));
});

test("an unavailable explicit session model fails instead of silently falling back", async () => {
  const missing = ModelSchema.Ref.make({
    providerID: ProviderSchema.ID.make("openai"),
    id: Model.ID.make("missing-model"),
  });
  const fallback = ModelSchema.Info.default(missing.providerID, Model.ID.make("fallback-model"));
  const selector = SessionRunnerModel.make(dependencies({ fallback }));

  const result = await Effect.runPromise(Effect.exit(selector.select(session("ses_model_missing", { model: missing }))));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelUnavailableError);
});

test("agent preferred model wins when the session has no explicit model", async () => {
  const preferred = ModelSchema.Info.default(ProviderSchema.ID.make("anthropic"), Model.ID.make("agent-preferred"));
  const fallback = ModelSchema.Info.default(ProviderSchema.ID.make("openai"), Model.ID.make("configured-default"));
  const agent = { ...AgentSchema.Info.default(agentID), model: { providerID: preferred.providerID, id: preferred.id } };
  const selector = SessionRunnerModel.make(dependencies({ agent, models: [preferred, fallback], fallback }));

  const selected = await Effect.runPromise(selector.select(session("ses_model_agent", { agent: agentID })));
  assert.equal(selected.info.id, preferred.id);
  assert.equal(selected.variant, undefined);
});

test("configured default is used when the selected agent has no available preference", async () => {
  const fallback = ModelSchema.Info.default(ProviderSchema.ID.make("openai"), Model.ID.make("configured-default"));
  const selector = SessionRunnerModel.make(dependencies({ fallback }));

  const selected = await Effect.runPromise(selector.select(session("ses_model_fallback", { agent: agentID })));
  assert.equal(selected.info.id, fallback.id);
  assert.equal(selected.variant, undefined);
});

test("model selection fails explicitly when no session, agent or configured model exists", async () => {
  const selector = SessionRunnerModel.make(dependencies({}));
  const result = await Effect.runPromise(Effect.exit(selector.select(session("ses_model_none"))));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelNotSelectedError);
});

test("disabled explicit models are unavailable even when present in the provider catalog", async () => {
  const providerID = ProviderSchema.ID.make("openai");
  const disabled = {
    ...ModelSchema.Info.default(providerID, Model.ID.make("disabled-model")),
    enabled: false,
  };
  const fallback = ModelSchema.Info.default(providerID, Model.ID.make("fallback-model"));
  const selector = SessionRunnerModel.make(dependencies({ models: [disabled, fallback], fallback }));
  const ref = ModelSchema.Ref.make({ providerID, id: disabled.id });

  const result = await Effect.runPromise(Effect.exit(selector.select(session("ses_model_disabled", { model: ref }))));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure") assert.ok(Cause.squash(result.cause) instanceof SessionRunnerModel.ModelUnavailableError);
});
