import assert from "node:assert/strict";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { createTuiState } from "../src/tui/solid/controllers/state.js";

test("Solid TUI state initializes project defaults and exposes reactive setters", () => {
  const config = ConfigSchema.parse({});
  const state = createTuiState({
    config,
    initialTheme: "codeagent",
    initialAgent: "build",
    messages: [],
    todos: [],
  });

  assert.equal(state.theme().name, "codeagent");
  assert.equal(state.model(), undefined);
  assert.equal(state.agentName(), "build");
  assert.deepEqual(state.messages(), []);
  assert.deepEqual(state.todos(), []);

  state.setInput("inspect the project");
  state.setBusy(true);
  state.setNotice("Ready");

  assert.equal(state.input(), "inspect the project");
  assert.equal(state.busy(), true);
  assert.equal(state.notice(), "Ready");
});
