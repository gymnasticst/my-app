import assert from "node:assert/strict";
import test from "node:test";
import { costFor, formatUsd, priceFor } from "../src/core/usage/pricing.js";
import { summarizeMessages, summarizeSessions } from "../src/core/usage/stats.js";
import type { Session, SessionMessage } from "../src/core/session/model.js";

function assistant(model: string, input: number, output: number, id = crypto.randomUUID()): SessionMessage {
  return {
    id,
    sessionId: "s1",
    role: "assistant",
    parts: [{ type: "text", text: "ok" }],
    model,
    usage: { input, output },
    createdAt: Date.now(),
  };
}

test("pricing: published prices and USD formatting", () => {
  const mini = priceFor("openai/gpt-4o-mini");
  assert.deepEqual(mini, { input: 0.15, output: 0.6 });
  assert.deepEqual(priceFor("mock/unknown-model"), undefined);
  assert.deepEqual(priceFor("gpt-4o-mini", { "gpt-4o-mini": { input: 1, output: 2 } }), { input: 1, output: 2 });
  assert.deepEqual(priceFor("anything", { "*": { input: 0.5, output: 1 } }), { input: 0.5, output: 1 });

  const cost = costFor({ input: 1_000_000, output: 1_000_000 }, { input: 2.5, output: 10 });
  assert.equal(cost.cost, 12.5);
  assert.equal(cost.priced, true);
  assert.deepEqual(costFor({ input: 100, output: 100 }, undefined), { cost: 0, priced: false });
  assert.equal(formatUsd(0), "$0.00");
  assert.equal(formatUsd(0.0042), "$0.0042");
  assert.equal(formatUsd(12.5), "$12.50");
});

test("usage: aggregates tokens and cost per model across a session", () => {
  const messages: SessionMessage[] = [
    assistant("gpt-4o-mini", 1_000_000, 0),
    assistant("gpt-4o-mini", 0, 500_000),
    assistant("unknown-model", 1000, 1000),
    { id: "u1", sessionId: "s1", role: "user", parts: [{ type: "text", text: "hi" }], createdAt: Date.now() },
  ];
  const summary = summarizeMessages(messages);
  assert.equal(summary.messages, 3);
  assert.equal(summary.input, 1_001_000);
  assert.equal(summary.output, 501_000);
  assert.equal(summary.priced, false);
  assert.deepEqual(summary.unpricedModels, ["unknown-model"]);
  const mini = summary.byModel.find((model) => model.model === "gpt-4o-mini");
  assert.ok(mini);
  assert.equal(mini.messages, 2);
  assert.equal(mini.input, 1_000_000);
  assert.equal(mini.output, 500_000);
  assert.equal(mini.cost, 0.15 + 0.3);
});

test("usage: summarizeSessions totals every session", () => {
  const sessions: Session[] = [
    { id: "s1", title: "one", directory: "/tmp", createdAt: 1, updatedAt: 1 },
    { id: "s2", title: "two", directory: "/tmp", createdAt: 2, updatedAt: 2 },
  ];
  const bySession: Record<string, SessionMessage[]> = { s1: [assistant("gpt-4o-mini", 10, 10)], s2: [] };
  const { sessions: entries, total } = summarizeSessions(sessions, (session) => bySession[session.id] ?? []);
  assert.equal(entries.length, 2);
  assert.equal(total.messages, 1);
  assert.equal(total.input, 10);
});
