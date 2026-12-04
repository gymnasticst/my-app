import assert from "node:assert/strict";
import test from "node:test";
import { createProviderCoreTuiProviderModelActions, createTuiProviderModelActions, type TuiProviderModelActionsOptions } from "../src/tui/solid/controllers/provider-model-actions.js";

test("empty Provider Core model picker stays on Models instead of redirecting to Providers", async () => {
  let currentDialog: { kind: string } | undefined;
  let items: Array<{ value: string; label: string; hint?: string }> = [];
  let error: string | undefined;
  const actions = createProviderCoreTuiProviderModelActions({
    dialogs: {
      get dialog() { return currentDialog as never; },
      open: (state, nextItems) => { currentDialog = state; items = nextItems ?? []; },
      setDialogItems: (nextItems) => { items = typeof nextItems === "function" ? nextItems(items) : nextItems; },
    },
    providerCore: { listModels: async () => [], listIntegrations: async () => [] },
    store: { updateSession: () => undefined },
    session: { activeSession: undefined },
    setModel: () => undefined,
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
    persistModel: () => undefined,
    setAuthProvider: () => undefined,
    setSecretInput: () => undefined,
  } as never);
  actions.openModelsDialog();
  assert.equal(currentDialog?.kind, "models");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(currentDialog?.kind, "models");
  assert.deepEqual(items, []);
  assert.equal(error, "No models are available yet. Open Providers to connect a provider.");
});

test("model picker discovers models asynchronously from configured providers", async () => {
  let dialog: { kind: string } | undefined;
  let items: Array<{ value: string; label: string; hint?: string }> = [];
  let error: string | undefined;
  const actions = createTuiProviderModelActions({
    dialogs: {
      get dialog() { return dialog as never; },
      open: (state, nextItems) => { dialog = state; items = nextItems ?? []; },
      setDialogItems: (nextItems) => { items = typeof nextItems === "function" ? nextItems(items) : nextItems; },
    },
    providers: {
      configuredModels: () => [],
      info: () => [{ id: "openrouter", name: "OpenRouter", local: false, configured: true, models: [] }],
      listModels: async () => ["openai/gpt-4o-mini", "anthropic/claude-3.7-sonnet"],
    },
    store: { updateSession: () => undefined }, session: { activeSession: undefined },
    setModel: () => undefined,
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
  } as unknown as TuiProviderModelActionsOptions);
  actions.openModelsDialog();
  assert.equal(dialog?.kind, "models");
  assert.equal(items[0]?.value, "__loading__");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(items.map((item) => item.value), [
    "openrouter/anthropic/claude-3.7-sonnet", "openrouter/openai/gpt-4o-mini",
  ]);
  assert.equal(error, undefined);
});

test("stale model discovery cannot replace a newer dialog", async () => {
  let resolveModels!: (models: string[]) => void;
  let dialog: { kind: string } | undefined;
  let items: Array<{ value: string; label: string }> = [];
  const actions = createTuiProviderModelActions({
    dialogs: {
      get dialog() { return dialog as never; },
      open: (state, nextItems) => { dialog = state; items = nextItems ?? []; },
      setDialogItems: (nextItems) => { items = typeof nextItems === "function" ? nextItems(items) : nextItems; },
    },
    providers: {
      configuredModels: () => [],
      info: () => [{ id: "custom", name: "Custom", local: false, configured: true, models: [] }],
      listModels: () => new Promise<string[]>((resolve) => { resolveModels = resolve; }),
    },
    store: { updateSession: () => undefined }, session: { activeSession: undefined },
    setModel: () => undefined, setError: () => undefined,
  } as unknown as TuiProviderModelActionsOptions);
  actions.openModelsDialog();
  dialog = { kind: "providers" };
  resolveModels(["model-a"]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(items, [{ value: "__loading__", label: "Loading available models…" }]);
});

test("applying a model validates it and persists it to the active session", () => {
  let selected: string | undefined;
  let updated: { id: string; patch: { model: string } } | undefined;
  let error: string | undefined;
  const actions = createTuiProviderModelActions({
    dialogs: { open: () => undefined },
    providers: { resolveModel: () => undefined },
    store: { updateSession: (id, patch) => { updated = { id, patch }; } },
    session: { activeSession: { id: "session-1" } },
    setModel: (value) => { selected = value; },
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
  } as unknown as TuiProviderModelActionsOptions);
  actions.applyModel("openrouter/openai/gpt-4o-mini");
  assert.equal(selected, "openrouter/openai/gpt-4o-mini");
  assert.deepEqual(updated, { id: "session-1", patch: { model: selected } });
  assert.equal(error, undefined);
});

test("provider-to-model discovery is owned by the provider controller", async () => {
  let dialog: { kind: string } | undefined = { kind: "providers" };
  let items: Array<{ value: string; label: string; hint?: string }> = [];
  let error: string | undefined;
  const actions = createTuiProviderModelActions({
    dialogs: {
      get dialog() { return dialog as never; },
      open: (state, nextItems) => { dialog = state; items = nextItems ?? []; },
      setDialogItems: (nextItems) => { items = typeof nextItems === "function" ? nextItems(items) : nextItems; },
    },
    providers: {
      configuredModels: () => [],
      info: () => [{ id: "openrouter", name: "OpenRouter", local: false, configured: true, models: [] }],
      listModels: async (_id: string, options?: { refresh?: boolean }) => {
        assert.equal(options?.refresh, true);
        return ["openai/gpt-4o-mini"];
      },
    },
    store: { updateSession: () => undefined }, session: { activeSession: undefined },
    setModel: () => undefined,
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
  } as unknown as TuiProviderModelActionsOptions);
  actions.openProviderModels("openrouter");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(dialog?.kind, "models");
  assert.deepEqual(items, [{
    value: "openrouter/openai/gpt-4o-mini",
    label: "openai/gpt-4o-mini",
    hint: "OpenRouter",
  }]);
  assert.equal(error, undefined);
});

test("model selection persists the default and active session through one owner", () => {
  let selected: string | undefined;
  let persisted: string | undefined;
  let updated: { id: string; patch: { model: string } } | undefined;
  let error: string | undefined;
  let recent: string | undefined;
  const actions = createTuiProviderModelActions({
    dialogs: { open: () => undefined },
    providers: { splitModelRef: () => ({ provider: "openrouter", model: "gpt-4o-mini" }) },
    store: { updateSession: (id, patch) => { updated = { id, patch }; } },
    session: { activeSession: { id: "session-1" } },
    setModel: (value) => { selected = value; },
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
    persistModel: (value) => { persisted = value; },
    recordRecentModel: (value) => { recent = value; },
  } as unknown as TuiProviderModelActionsOptions);
  assert.equal(actions.selectModel("openrouter/openai/gpt-4o-mini"), true);
  assert.equal(selected, "openrouter/openai/gpt-4o-mini");
  assert.equal(persisted, selected);
  assert.equal(recent, selected);
  assert.deepEqual(updated, { id: "session-1", patch: { model: selected } });
  assert.equal(error, undefined);
});

test("failed model persistence does not update the active model", () => {
  let selected: string | undefined;
  let error: string | undefined;
  const actions = createTuiProviderModelActions({
    dialogs: { open: () => undefined },
    providers: { splitModelRef: () => ({ provider: "openrouter", model: "gpt-4o-mini" }) },
    store: { updateSession: () => undefined },
    session: { activeSession: undefined },
    setModel: (value) => { selected = value; },
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
    persistModel: () => { throw new Error("read-only config"); },
  } as unknown as TuiProviderModelActionsOptions);
  assert.equal(actions.selectModel("openrouter/openai/gpt-4o-mini"), false);
  assert.equal(selected, undefined);
  assert.equal(error, "read-only config");
});

test("selecting an unconfigured provider opens shared authentication dialog", () => {
  let closed = false;
  let opened: { kind: string } | undefined;
  let authProvider: string | undefined;
  let secret = "stale-secret";
  const actions = createTuiProviderModelActions({
    dialogs: {
      close: () => { closed = true; },
      open: (state) => { opened = state; },
    },
    providers: {
      info: () => [{ id: "openrouter", name: "OpenRouter", local: false, configured: false, models: [] }],
    },
    store: { updateSession: () => undefined },
    session: { activeSession: undefined },
    setModel: () => undefined,
    setError: () => undefined,
    persistModel: () => undefined,
    setAuthProvider: (value) => { authProvider = value; },
    setSecretInput: (value) => { secret = typeof value === "function" ? value(secret) : value; },
  } as unknown as TuiProviderModelActionsOptions);
  actions.selectProvider("openrouter");
  assert.equal(authProvider, "openrouter");
  assert.equal(secret, "");
  assert.equal(closed, true);
  assert.equal(opened?.kind, "providerAuth");
});

test("unknown provider selection reports a clear error without opening authentication", () => {
  let error: string | undefined;
  let opened = false;
  const actions = createTuiProviderModelActions({
    dialogs: { open: () => { opened = true; } },
    providers: { info: () => [] },
    store: { updateSession: () => undefined },
    session: { activeSession: undefined },
    setModel: () => undefined,
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
    persistModel: () => undefined,
    setAuthProvider: () => undefined,
    setSecretInput: () => undefined,
  } as unknown as TuiProviderModelActionsOptions);
  actions.selectProvider("missing");
  assert.equal(error, "Provider not found: missing");
  assert.equal(opened, false);
});
