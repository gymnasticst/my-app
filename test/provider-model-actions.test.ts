import assert from "node:assert/strict";
import test from "node:test";
import { createProviderCoreTuiProviderModelActions } from "../src/tui/solid/controllers/provider-model-actions.js";

function harness(providerCore: {
  listModels(providerID?: string): Promise<Array<{
    providerID: string; id: string; ref: string; name: string; context: number;
    output: number; tools: boolean; attachment: boolean; input: readonly string[];
  }>>;
  listIntegrations(): Promise<Array<{ id: string; name: string; methods: never[]; connections: Array<{ type: string }> }>>;
  discoverModels?(providerID: string): Promise<Array<{
    providerID: string; id: string; ref: string; name: string; context: number;
    output: number; tools: boolean; attachment: boolean; input: readonly string[];
  }>>;
}) {
  let dialog: { kind: string } | undefined;
  let items: Array<{ value: string; label: string; hint?: string }> = [];
  let error: string | undefined;
  let selected: string | undefined;
  let persisted: string | undefined;
  let authProvider: string | undefined;
  let secret = "stale";
  let updated: { id: string; patch: { model: string } } | undefined;
  const actions = createProviderCoreTuiProviderModelActions({
    dialogs: {
      get dialog() { return dialog as never; },
      open: (state, nextItems) => { dialog = state; items = nextItems ?? []; },
      close: () => { dialog = undefined; },
      setDialogItems: (nextItems) => { items = typeof nextItems === "function" ? nextItems(items) : nextItems; },
    },
    providerCore,
    store: { updateSession: (id, patch) => { updated = { id, patch }; } },
    session: { activeSession: { id: "session-1" } },
    setModel: (value) => { selected = value; },
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
    persistModel: (value) => { persisted = value; },
    setAuthProvider: (value) => { authProvider = value; },
    setSecretInput: (value) => { secret = typeof value === "function" ? value(secret) : value; },
  } as never);
  return {
    actions,
    state: () => ({ dialog, items, error, selected, persisted, authProvider, secret, updated }),
  };
}

const model = (providerID: string, id: string) => ({
  providerID, id, ref: providerID + "/" + id, name: id, context: 128000,
  output: 8192, tools: true, attachment: false, input: ["text"],
});

test("empty Provider Core model picker stays on Models and reports guidance", async () => {
  const h = harness({ listModels: async () => [], listIntegrations: async () => [] });
  h.actions.openModelsDialog();
  assert.equal(h.state().dialog?.kind, "models");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(h.state().dialog?.kind, "models");
  assert.deepEqual(h.state().items, []);
  assert.equal(h.state().error, "No models are available yet. Open Providers to connect a provider.");
});

test("Provider Core model picker discovers and persists model selection", async () => {
  const h = harness({
    listModels: async (providerID) => providerID ? [model(providerID, "claude-sonnet")] : [model("anthropic", "claude-sonnet")],
    listIntegrations: async () => [{
      id: "anthropic", name: "Anthropic", methods: [],
      connections: [{ type: "credential" }],
    }],
  });
  h.actions.openModelsDialog();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(h.state().items.map((item) => item.value), ["anthropic/claude-sonnet"]);
  h.actions.selectModel("anthropic/claude-sonnet");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(h.state().selected, "anthropic/claude-sonnet");
  assert.equal(h.state().persisted, "anthropic/claude-sonnet");
  assert.deepEqual(h.state().updated, {
    id: "session-1",
    patch: { model: "anthropic/claude-sonnet" },
  });
  assert.equal(h.state().error, undefined);
});

test("selecting an unconfigured Provider Core integration opens shared authentication", async () => {
  const h = harness({
    listModels: async () => [],
    listIntegrations: async () => [{
      id: "anthropic", name: "Anthropic", methods: [], connections: [],
    }],
  });
  h.actions.selectProvider("anthropic");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(h.state().authProvider, "anthropic");
  assert.equal(h.state().secret, "");
  assert.equal(h.state().dialog?.kind, "providerAuth");
});

test("provider selector lists connected custom integrations with their connection status", async () => {
  const h = harness({
    listModels: async () => [],
    listIntegrations: async () => [{
      id: "custom-gateway", name: "Custom Gateway", methods: [],
      connections: [{ type: "credential" }],
    }],
  });
  h.actions.openProvidersDialog();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const custom = h.state().items.find((item) => item.value === "custom-gateway");
  assert.deepEqual(custom, {
    value: "custom-gateway",
    label: "Custom Gateway",
    hint: "connected",
  });
});

test("connected provider with an empty catalog discovers models before showing the picker", async () => {
  let discoveryCalls = 0;
  const h = harness({
    listModels: async () => [],
    listIntegrations: async () => [{
      id: "custom-gateway", name: "Custom Gateway", methods: [],
      connections: [{ type: "credential" }],
    }],
    discoverModels: async (providerID) => {
      discoveryCalls++;
      return [model(providerID, "chat-model")];
    },
  });
  h.actions.openProvidersDialog();
  await new Promise((resolve) => setTimeout(resolve, 0));
  h.actions.selectProvider("custom-gateway");
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(discoveryCalls, 1);
  assert.equal(h.state().dialog?.kind, "models");
  assert.deepEqual(h.state().items.map((item) => item.value), ["custom-gateway/chat-model"]);
});

test("stale Provider Core model discovery cannot replace a newer dialog", async () => {
  let resolveModels!: (models: ReturnType<typeof model>[]) => void;
  const h = harness({
    listModels: async () => new Promise((resolve) => { resolveModels = resolve; }),
    listIntegrations: async () => [],
  });
  h.actions.openModelsDialog();
  h.actions.openProvidersDialog();
  resolveModels([model("openai", "gpt-test")]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(h.state().dialog?.kind, "providers");
  assert.ok(h.state().items.some((item) => item.value === "openai"));
});
