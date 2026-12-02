import type { Config } from "../config/schema.js";

/** USD per 1M tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

interface PriceRule {
  match: RegExp;
  price: ModelPrice;
}

/**
 * Published list prices for common models, USD per 1M tokens. These are a
 * convenience for the stats view, not a billing source of truth; a `pricing`
 * block in codeagent.json overrides any entry.
 */
export const DEFAULT_PRICES: PriceRule[] = [
  { match: /gpt-4o-mini/i, price: { input: 0.15, output: 0.6 } },
  { match: /gpt-4o/i, price: { input: 2.5, output: 10 } },
  { match: /gpt-4\.1-mini/i, price: { input: 0.4, output: 1.6 } },
  { match: /gpt-4\.1-nano/i, price: { input: 0.1, output: 0.4 } },
  { match: /gpt-4\.1/i, price: { input: 2, output: 8 } },
  { match: /gpt-5/i, price: { input: 1.25, output: 10 } },
  { match: /o4-mini/i, price: { input: 1.1, output: 4.4 } },
  { match: /o3-mini/i, price: { input: 1.1, output: 4.4 } },
  { match: /o3/i, price: { input: 2, output: 8 } },
  { match: /claude.*(3[.-]5|3[.-]7)?.*haiku|claude-haiku/i, price: { input: 0.8, output: 4 } },
  { match: /claude.*opus/i, price: { input: 15, output: 75 } },
  { match: /claude.*sonnet/i, price: { input: 3, output: 15 } },
  { match: /gemini-2\.5-flash/i, price: { input: 0.3, output: 2.5 } },
  { match: /gemini-2\.5-pro/i, price: { input: 1.25, output: 10 } },
  { match: /gemini-2\.0-flash/i, price: { input: 0.1, output: 0.4 } },
  { match: /gemini/i, price: { input: 0.3, output: 2.5 } },
  { match: /deepseek-reasoner/i, price: { input: 0.55, output: 2.19 } },
  { match: /deepseek/i, price: { input: 0.27, output: 1.1 } },
  { match: /qwen/i, price: { input: 0.4, output: 1.2 } },
  { match: /llama|mixtral|mistral/i, price: { input: 0.2, output: 0.6 } },
];

export function priceFor(modelId: string | undefined, overrides?: Config["pricing"]): ModelPrice | undefined {
  if (!modelId) return undefined;
  if (overrides) {
    const exact = overrides[modelId];
    if (exact) return exact;
    const bare = modelId.includes("/") ? modelId.slice(modelId.indexOf("/") + 1) : modelId;
    const byBare = overrides[bare];
    if (byBare) return byBare;
    const wildcard = overrides["*"];
    if (wildcard) return wildcard;
    for (const [pattern, price] of Object.entries(overrides)) {
      if (pattern === modelId || pattern === bare || pattern === "*") continue;
      try {
        if (new RegExp(pattern, "i").test(modelId)) return price;
      } catch {
        // Treat an invalid pattern as a plain key we already checked.
      }
    }
  }
  return DEFAULT_PRICES.find((rule) => rule.match.test(modelId))?.price;
}

export interface CostBreakdown {
  cost: number;
  priced: boolean;
}

export function costFor(
  usage: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number } | undefined,
  price: ModelPrice | undefined,
): CostBreakdown {
  if (!usage) return { cost: 0, priced: Boolean(price) };
  if (!price) return { cost: 0, priced: false };
  const input = usage.input ?? 0;
  const output = usage.output ?? 0;
  const cost =
    (input / 1_000_000) * price.input +
    (output / 1_000_000) * price.output +
    ((usage.cacheRead ?? 0) / 1_000_000) * (price.cacheRead ?? price.input * 0.1) +
    ((usage.cacheWrite ?? 0) / 1_000_000) * (price.cacheWrite ?? price.input * 1.25);
  return { cost, priced: true };
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}
