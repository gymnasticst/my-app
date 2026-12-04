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


test("slash /btw generates a side answer without submitting to the main agent", async () => {
  let opened: { kind: string; category?: string } | undefined;
  let notice: string | undefined;
  let error: string | undefined;
  const handler = createSlashCommandHandler({
    session: { activeSession: { id: "session-1" } },
    agentRuntime: { askSideQuestion: async ({ sessionId, prompt }: { sessionId: string; prompt: string }) => {
      assert.equal(sessionId, "session-1");
      assert.equal(prompt, "What changed?");
      return "A concise answer.";
    } },
    dialogs: { open: (state: { kind: string; category?: string }) => { opened = state; } },
    setNotice: (value: string | undefined) => { notice = value; },
    setError: (value: string | undefined) => { error = value; },
  } as unknown as SlashCommandDependencies);

  handler("/btw What changed?");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opened?.kind, "btwAnswer");
  assert.equal(opened?.category, "What changed?");
  assert.equal(notice, undefined);
  assert.equal(error, undefined);
});

test("slash /btw requires a session and a question", () => {
  let error: string | undefined;
  const handler = createSlashCommandHandler({
    session: { activeSession: undefined },
    setError: (value: string | undefined) => { error = value; },
  } as unknown as SlashCommandDependencies);
  handler("/btw");
  assert.equal(error, "Open a session before asking /btw.");
});


test("slash /goal sets, pauses, resumes, completes and clears a persisted session goal", () => {
  let stored: { objective: string; status: "active" | "paused" | "complete"; createdAt: number; updatedAt: number } | undefined;
  let view: typeof stored;
  let notice: string | undefined;
  let error: string | undefined;
  const store = {
    getGoal: () => stored,
    setGoal: (_id: string, next: typeof stored) => { stored = { ...next! , updatedAt: Date.now() }; return stored; },
    clearGoal: () => { stored = undefined; return true; },
  };
  const handler = createSlashCommandHandler({
    session: { activeSession: { id: "session-1" } },
    agentRuntime: { store },
    setGoal: (next: typeof stored | ((current: typeof stored) => typeof stored)) => { view = typeof next === "function" ? next(view) : next; },
    setNotice: (next: string | undefined) => { notice = next; },
    setError: (next: string | undefined) => { error = next; },
  } as unknown as SlashCommandDependencies);

  handler("/goal Implement a reliable provider setup");
  assert.equal(stored?.status, "active");
  assert.equal(view?.objective, "Implement a reliable provider setup");
  handler("/goal pause with trailing text");
  assert.equal(stored?.status, "paused");
  handler("/goal resume");
  assert.equal(stored?.status, "active");
  handler("/goal complete");
  assert.equal(stored?.status, "complete");
  handler("/goal clear");
  assert.equal(stored, undefined);
  assert.equal(view, undefined);
  assert.equal(notice, "Goal cleared.");
  assert.equal(error, undefined);
});

test("slash /fork opens the message picker without running a new prompt", () => {
  let opened = 0;
  let submitted = 0;
  const handler = createSlashCommandHandler({
    openForkDialog: () => { opened++; },
    submit: () => { submitted++; },
  } as unknown as SlashCommandDependencies);

  handler("/fork");

  assert.equal(opened, 1);
  assert.equal(submitted, 0);
});
