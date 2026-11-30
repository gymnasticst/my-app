import type { Config } from "../config/schema.js";
import type { Session, SessionMessage } from "../session/model.js";
import { costFor, priceFor, type ModelPrice } from "./pricing.js";

export interface ModelUsage {
  model: string;
  messages: number;
  input: number;
  output: number;
  cost: number;
  priced: boolean;
}

export interface UsageSummary {
  messages: number;
  input: number;
  output: number;
  cost: number;
  priced: boolean;
  unpricedModels: string[];
  byModel: ModelUsage[];
}

export function summarizeMessages(
  messages: SessionMessage[],
  overrides?: Config["pricing"],
): UsageSummary {
  const byModel = new Map<string, ModelUsage>();
  const prices = new Map<string, ModelPrice | undefined>();
  let input = 0;
  let output = 0;
  let cost = 0;
  let priced = true;

  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const usage = message.usage;
    if (!usage) continue;
    const model = message.model ?? "unknown";
    if (!byModel.has(model)) {
      const price = priceFor(model, overrides);
      prices.set(model, price);
      byModel.set(model, { model, messages: 0, input: 0, output: 0, cost: 0, priced: Boolean(price) });
    }
    const entry = byModel.get(model)!;
    const breakdown = costFor(usage, prices.get(model));
    const inTokens = usage.input ?? 0;
    const outTokens = usage.output ?? 0;
    entry.messages += 1;
    entry.input += inTokens;
    entry.output += outTokens;
    entry.cost += breakdown.cost;
    entry.priced = entry.priced && breakdown.priced;
    if (!breakdown.priced) priced = false;
    input += inTokens;
    output += outTokens;
    cost += breakdown.cost;
  }

  const models = [...byModel.values()].sort((a, b) => b.input + b.output - (a.input + a.output));
  return {
    messages: models.reduce((sum, model) => sum + model.messages, 0),
    input,
    output,
    cost,
    priced,
    unpricedModels: models.filter((model) => !model.priced).map((model) => model.model),
    byModel: models,
  };
}

export interface SessionUsage {
  session: Session;
  summary: UsageSummary;
}

export function summarizeSessions(
  sessions: Session[],
  messagesBySession: (session: Session) => SessionMessage[],
  overrides?: Config["pricing"],
): { sessions: SessionUsage[]; total: UsageSummary } {
  const entries = sessions.map((session) => ({
    session,
    summary: summarizeMessages(messagesBySession(session), overrides),
  }));
  const total = summarizeMessages(
    entries.flatMap((entry) => messagesBySession(entry.session)),
    overrides,
  );
  return { sessions: entries, total };
}
