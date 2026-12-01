import { z } from "zod";
import { defineTool, type Tool, type ToolResult } from "./types.js";
import { ToolError } from "./tool-error.js";
import { truncateMiddle } from "../../util/text.js";
import { combineSignals } from "../../util/stream.js";
import { htmlToText } from "./webfetch.js";

const DEFAULT_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const MAX_QUERY_LENGTH = 600;

interface BraveResult {
  title?: unknown;
  url?: unknown;
  description?: unknown;
  extra_snippets?: unknown;
}

interface BravePayload {
  query?: {
    original?: unknown;
    more_results_available?: unknown;
  };
  web?: {
    results?: unknown;
  };
}

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function readable(value: unknown): string {
  return typeof value === "string" ? htmlToText(value).trim() : "";
}

function parseResult(value: unknown): { title: string; url: string; description: string; extra: string[] } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const result = value as BraveResult;
  if (typeof result.url !== "string" || typeof result.title !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(result.url);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const snippets = Array.isArray(result.extra_snippets)
    ? result.extra_snippets.filter((item): item is string => typeof item === "string").slice(0, 3).map(readable)
    : [];
  return {
    title: readable(result.title) || url.hostname,
    url: url.href,
    description: readable(result.description),
    extra: snippets,
  };
}

export const websearchTool: Tool = defineTool({
  name: "websearch",
  description:
    "Search the public web using Brave Search and return ranked source titles, URLs and snippets. Use webfetch to read a specific result URL.",
  schema: z.object({
    query: z.string().trim().min(1).max(MAX_QUERY_LENGTH).describe("Search query (up to 600 characters)"),
    count: z.number().int().min(1).max(20).optional().describe("Maximum number of results (default 8)"),
    country: z.string().regex(/^(?:[A-Za-z]{2}|ALL)$/).optional().describe("Two-letter country code or ALL"),
    searchLang: z.string().min(2).max(8).optional().describe("Search result language, for example en or uk"),
    freshness: z.enum(["pd", "pw", "pm", "py"]).optional().describe("Limit results to the last day, week, month or year"),
    timeout: z.number().int().min(1000).max(120000).optional().describe("Request timeout in milliseconds"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const approval = await context.permissions.ensure({
      sessionId: context.sessionId,
      action: "websearch",
      resource: input.query,
      title: "Search the web: " + input.query,
    });
    if (!approval.allowed) {
      return { title: "websearch: " + input.query, output: "Permission denied: the web search was not performed.", isError: true, denied: true };
    }

    const settings = context.config.websearch;
    const endpoint = settings?.baseURL ?? DEFAULT_ENDPOINT;
    let endpointUrl: URL;
    try {
      endpointUrl = new URL(endpoint);
    } catch {
      throw new ToolError("Invalid websearch.baseURL. Use the HTTPS Brave Search endpoint or a trusted local test endpoint.");
    }
    if (endpointUrl.protocol !== "https:" && !(endpointUrl.protocol === "http:" && isLocalHost(endpointUrl.hostname))) {
      throw new ToolError("Web search endpoints must use HTTPS. HTTP is permitted only for localhost.");
    }

    const configuredKey = settings?.apiKey?.trim();
    const environmentKey = process.env.BRAVE_SEARCH_API_KEY ?? process.env.BRAVE_API_KEY;
    const apiKey = configuredKey || (endpoint === DEFAULT_ENDPOINT ? environmentKey?.trim() : undefined);
    if (!apiKey) {
      throw new ToolError(
        "Brave Search API key is not configured. Set BRAVE_SEARCH_API_KEY, or set websearch.apiKey for a trusted custom endpoint. See https://api.search.brave.com/",
      );
    }

    const url = new URL(endpointUrl.href);
    url.searchParams.set("q", input.query);
    url.searchParams.set("count", String(input.count ?? 8));
    url.searchParams.set("text_decorations", "false");
    url.searchParams.set("extra_snippets", "true");
    const country = input.country ?? settings?.country;
    const searchLang = input.searchLang ?? settings?.searchLang;
    if (country) url.searchParams.set("country", country.toUpperCase());
    if (searchLang) url.searchParams.set("search_lang", searchLang.toLowerCase());
    if (settings?.uiLang) url.searchParams.set("ui_lang", settings.uiLang);
    if (settings?.safeSearch) url.searchParams.set("safesearch", settings.safeSearch);
    if (input.freshness) url.searchParams.set("freshness", input.freshness);

    const response = await fetch(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        "X-Subscription-Token": apiKey,
        "User-Agent": "ferro/0.1 (+https://ferro.dev)",
      },
      signal: combineSignals(input.timeout ?? 30_000, context.signal),
    }).catch((error) => {
      throw new ToolError("Web search request failed: " + (error instanceof Error ? error.message : String(error)));
    });

    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 500);
      if (response.status === 401 || response.status === 403) {
        throw new ToolError("Brave Search rejected the API key or plan (" + response.status + "). Check BRAVE_SEARCH_API_KEY and the active Brave Search plan.");
      }
      if (response.status === 429) throw new ToolError("Brave Search rate limit reached (429). Retry after the provider limit resets.");
      throw new ToolError("Brave Search failed (" + response.status + "): " + detail);
    }

    let payload: BravePayload;
    try {
      payload = (await response.json()) as BravePayload;
    } catch {
      throw new ToolError("Brave Search returned invalid JSON.");
    }
    const rawResults = Array.isArray(payload.web?.results) ? payload.web.results : [];
    const results = rawResults.map(parseResult).filter((item): item is NonNullable<typeof item> => Boolean(item));
    if (!results.length) {
      return {
        title: "websearch: " + input.query,
        output: "No web results were returned for: " + input.query,
        metadata: { provider: "brave", count: 0, moreResultsAvailable: payload.query?.more_results_available === true },
      };
    }

    const sections = results.map((result, index) => {
      const snippets = [result.description, ...result.extra].filter(Boolean);
      return [
        String(index + 1) + ". " + result.title,
        "URL: " + result.url,
        ...snippets.map((snippet, snippetIndex) => (snippetIndex === 0 ? "Snippet: " : "More: ") + snippet),
      ].join("\\n");
    });
    const original = typeof payload.query?.original === "string" ? payload.query.original : input.query;
    const more = payload.query?.more_results_available === true;
    return {
      title: "websearch: " + original + " (" + results.length + ")",
      output: truncateMiddle("Search results for: " + original + "\\n\\n" + sections.join("\\n\\n") + (more ? "\\n\\nMore results are available; refine the query or request another page." : ""), 35_000),
      metadata: {
        provider: "brave",
        count: results.length,
        moreResultsAvailable: more,
        sources: results.map(({ title, url }) => ({ title, url })),
      },
    };
  },
});
