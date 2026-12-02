import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import test from "node:test";
import { ConfigSchema } from "../src/core/config/schema.js";
import { PermissionEngine } from "../src/core/permission/engine.js";
import { websearchTool } from "../src/core/tools/websearch.js";
import { createLogger } from "../src/util/log.js";

async function searchServer(
  handler: (url: URL, token: string | undefined, res: import("node:http").ServerResponse) => void,
) {
  const requests: { url: URL; token?: string }[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const token = req.headers["x-subscription-token"];
    requests.push({ url, token: typeof token === "string" ? token : undefined });
    handler(url, typeof token === "string" ? token : undefined, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    baseURL: "http://127.0.0.1:" + address.port + "/res/v1/web/search",
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

function toolContext(configValue: unknown) {
  const config = ConfigSchema.parse(configValue);
  return {
    directory: process.cwd(),
    sessionId: "ses_websearch_test",
    config,
    permissions: new PermissionEngine(config, undefined, { autoApprove: true }),
    logger: createLogger("test.websearch"),
  };
}

test("websearch: sends query and API token, returns ranked source citations", async (t) => {
  const server = await searchServer((_url, _token, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      query: { original: "CodeAgent coding agent", more_results_available: true },
      web: {
        results: [
          {
            title: "CodeAgent Project",
            url: "https://example.org/codeagent",
            description: "An <strong>AI coding agent</strong> for terminals.",
            extra_snippets: ["Supports tools and sessions."],
          },
          { title: "CodeAgent Docs", url: "https://docs.example.org/codeagent", description: "Documentation." },
        ],
      },
    }));
  });
  t.after(() => server.close());

  const context = toolContext({
    websearch: { provider: "brave", apiKey: "unit-test-token", baseURL: server.baseURL, country: "UA", searchLang: "uk" },
  });
  const result = await websearchTool.execute({ query: "CodeAgent coding agent", count: 5 }, context);

  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0]?.token, "unit-test-token");
  assert.equal(server.requests[0]?.url.searchParams.get("q"), "CodeAgent coding agent");
  assert.equal(server.requests[0]?.url.searchParams.get("count"), "5");
  assert.equal(server.requests[0]?.url.searchParams.get("country"), "UA");
  assert.equal(server.requests[0]?.url.searchParams.get("search_lang"), "uk");
  assert.match(result.output, /1\. CodeAgent Project/);
  assert.match(result.output, /https:\/\/example\.org\/codeagent/);
  assert.match(result.output, /AI coding agent for terminals/);
  assert.equal(result.metadata?.count, 2);
  assert.equal(result.metadata?.moreResultsAvailable, true);
});

test("websearch: blocks permission-denied searches before making a request", async (t) => {
  let requests = 0;
  const server = await searchServer((_url, _token, res) => {
    requests++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ web: { results: [] } }));
  });
  t.after(() => server.close());

  const config = ConfigSchema.parse({
    permission: { websearch: "deny" },
    websearch: { apiKey: "unit-test-token", baseURL: server.baseURL },
  });
  const context = {
    directory: process.cwd(),
    sessionId: "ses_websearch_denied",
    config,
    permissions: new PermissionEngine(config),
    logger: createLogger("test.websearch.denied"),
  };
  const result = await websearchTool.execute({ query: "private query" }, context);

  assert.equal(result.denied, true);
  assert.equal(requests, 0);
});

test("websearch: requires explicit credentials for custom endpoints", async () => {
  const context = toolContext({
    websearch: { baseURL: "https://search.example.org/api" },
  });
  await assert.rejects(
    () => websearchTool.execute({ query: "test" }, context),
    /API key is not configured/,
  );
});

test("websearch: refuses non-HTTPS remote endpoints", async () => {
  const context = toolContext({
    websearch: { apiKey: "unit-test-token", baseURL: "http://search.example.org/api" },
  });
  await assert.rejects(
    () => websearchTool.execute({ query: "test" }, context),
    /must use HTTPS/,
  );
});

test("websearch: reports provider rate limits clearly", async (t) => {
  const server = await searchServer((_url, _token, res) => {
    res.writeHead(429, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "rate limited" }));
  });
  t.after(() => server.close());

  const context = toolContext({
    websearch: { apiKey: "unit-test-token", baseURL: server.baseURL },
  });
  await assert.rejects(
    () => websearchTool.execute({ query: "test" }, context),
    /rate limit reached/,
  );
});
