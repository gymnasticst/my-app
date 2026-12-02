import assert from "node:assert/strict";
import test from "node:test";
import { getTheme } from "../src/tui/themes.js";
import {
  createTuiSettingsActions,
  type TuiSettingsActionsOptions,
} from "../src/tui/solid/controllers/settings-actions.js";

test("agent cycling follows the current selection and persists it to the active session", () => {
  let selected = "build";
  let updated: { id: string; patch: { agent: string } } | undefined;
  const actions = createTuiSettingsActions({
    dialogs: { open: () => undefined },
    providers: { configuredModels: () => [], info: () => [], resolveModel: () => undefined },
    agents: new Map([
      ["build", { name: "build", mode: "primary" }],
      ["plan", { name: "plan", mode: "primary" }],
      ["helper", { name: "helper", mode: "subagent" }],
    ]),
    store: { updateSession: (id, patch) => { updated = { id, patch }; } },
    session: { activeSession: { id: "session-1", agent: "build" } },
    theme: () => getTheme("codeagent"),
    appConfig: () => ({}),
    agentName: () => selected,
    setTheme: () => undefined,
    setModel: () => undefined,
    setAgentName: (value) => { selected = typeof value === "function" ? value(selected) : value; },
    setError: () => undefined,
  } as unknown as TuiSettingsActionsOptions);

  actions.cycleAgent(1);

  assert.equal(selected, "plan");
  assert.deepEqual(updated, { id: "session-1", patch: { agent: "plan" } });
});


test("empty model picker opens provider discovery instead of an empty model list", () => {
  const opened: Array<{ kind: string; items: Array<{ value: string; label: string }> }> = [];
  const actions = createTuiSettingsActions({
    dialogs: { open: (state, items) => opened.push({ kind: state.kind, items }) },
    providers: {
      configuredModels: () => [],
      info: () => [{
        id: "openrouter",
        name: "OpenRouter",
        local: false,
        configured: false,
        models: [],
      }],
      resolveModel: () => undefined,
    },
    agents: new Map(),
    store: { updateSession: () => undefined },
    session: { activeSession: undefined },
    theme: () => getTheme("codeagent"),
    appConfig: () => ({}),
    agentName: () => "build",
    setTheme: () => undefined,
    setModel: () => undefined,
    setAgentName: () => undefined,
    setError: () => undefined,
  } as unknown as TuiSettingsActionsOptions);

  actions.openModelsDialog();

  assert.equal(opened[0]?.kind, "providers");
  assert.deepEqual(opened[0]?.items, [{ value: "openrouter", label: "OpenRouter", hint: "API key not configured" }]);
});
