import assert from "node:assert/strict";
import test from "node:test";
import {
  createSlashCommandHandler,
  type SlashCommandDependencies,
} from "../src/tui/solid/controllers/slash-commands.js";

test("slash command controller reports current project, session, agent and model status", () => {
  let notice: string | undefined;
  let error: string | undefined;
  const handler = createSlashCommandHandler({
    directory: "/workspace/project",
    git: { isRepo: true, branch: "main", status: "clean" },
    session: { activeSession: { title: "Current task" } },
    agentName: () => "build",
    model: () => "openai/gpt-4o",
    setNotice: (value) => { notice = typeof value === "function" ? value(notice) : value; },
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
  } as unknown as SlashCommandDependencies);

  handler("/status");

  assert.match(notice ?? "", /Project: \/workspace\/project/);
  assert.match(notice ?? "", /Session: Current task/);
  assert.match(notice ?? "", /Agent: build/);
  assert.match(notice ?? "", /Model: openai\/gpt-4o/);
  assert.match(notice ?? "", /Git: main · clean/);
  assert.equal(error, undefined);
});

test("slash command controller reports unknown commands without invoking unrelated actions", () => {
  let error: string | undefined;
  const handler = createSlashCommandHandler({
    fileCommands: [],
    setError: (value) => { error = typeof value === "function" ? value(error) : value; },
  } as unknown as SlashCommandDependencies);

  handler("/does-not-exist");

  assert.equal(error, "Unknown command /does-not-exist — press Ctrl+P for the command palette.");
});
