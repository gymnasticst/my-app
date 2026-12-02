import { z } from "zod";
import { defineTool, type Tool, type ToolResult } from "./types.js";
import { ToolError } from "./tool-error.js";
import { truncateMiddle } from "../../util/text.js";
import { combineSignals } from "../../util/stream.js";

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    mdash: "—",
    ndash: "–",
    hellip: "…",
    laquo: "«",
    raquo: "»",
  };
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => named[name.toLowerCase()] ?? match);
}

export function htmlToText(html: string): string {
  let text = html
    .replace(/<script[\s\S]*?<\/script\s*[^>]*>/gi, " ")
    .replace(/<style[\s\S]*?<\/style\s*[^>]*>/gi, " ")
    .replace(/<!--[\s\S]*?--!?>(?=\s|$|<)/g, " ")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, " ");
  text = decodeEntities(text);
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line, index, all) => line !== "" || (index > 0 && all[index - 1] !== ""))
    .join("\n")
    .trim();
}

export const webfetchTool: Tool = defineTool({
  name: "webfetch",
  description: "Fetch a public http(s) URL and return readable text (HTML is converted to plain text).",
  schema: z.object({
    url: z.string().url().describe("URL to fetch"),
    timeout: z.number().int().min(1000).max(120000).optional().describe("Timeout in ms (default 30000)"),
  }),
  async execute(input, context): Promise<ToolResult> {
    const url = new URL(input.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new ToolError("Only http(s) URLs are supported.");
    }
    const approval = await context.permissions.ensure({
      sessionId: context.sessionId,
      action: "webfetch",
      resource: input.url,
      title: `Fetch ${input.url}`,
    });
    if (!approval.allowed) {
      return { title: input.url, output: "Permission denied: this URL was not fetched.", isError: true, denied: true };
    }
    const response = await fetch(input.url, {
      headers: { "user-agent": "ferro/0.1 (+https://ferro.dev)", accept: "text/html,application/json,text/plain,*/*" },
      redirect: "follow",
      signal: combineSignals(input.timeout ?? 30_000, context.signal),
    }).catch((error) => {
      throw new ToolError(`Fetch failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    if (!response.ok) throw new ToolError(`Fetch failed: ${response.status} ${response.statusText}`);
    const contentType = response.headers.get("content-type") ?? "";
    const raw = await response.text();
    const text = /html/i.test(contentType) ? htmlToText(raw) : raw;
    const body = truncateMiddle(text, 50_000);
    return {
      title: `${url.host}${url.pathname === "/" ? "" : url.pathname}`,
      output: body || "(empty response)",
      metadata: { status: response.status, contentType, bytes: raw.length },
    };
  },
});
