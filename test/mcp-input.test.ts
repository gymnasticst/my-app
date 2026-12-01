import assert from "node:assert/strict";
import test from "node:test";
import { parseCommandLine, validateMcpServerName } from "../src/tui/mcp-input.js";

test("MCP command input respects single and double quoted arguments", () => {
  assert.deepEqual(
    parseCommandLine(`npx -y "some mcp package" --config 'path with spaces.json'`),
    ["npx", "-y", "some mcp package", "--config", "path with spaces.json"],
  );
});

test("MCP command input supports escaped whitespace and empty quoted arguments", () => {
  assert.deepEqual(parseCommandLine(String.raw`node server.js file\ with\ spaces ""`), [
    "node", "server.js", "file with spaces", "",
  ]);
});

test("MCP command input rejects malformed quotes and empty commands", () => {
  assert.throws(() => parseCommandLine("node 'unfinished"), /unmatched quote/);
  assert.throws(() => parseCommandLine("node trailing\\"), /unfinished escape/);
  assert.throws(() => parseCommandLine("  "), /cannot be empty/);
});

test("MCP server names are trimmed and restricted to safe config keys", () => {
  assert.equal(validateMcpServerName("  github-tools "), "github-tools");
  assert.throws(() => validateMcpServerName("../outside"), /Use 1–64/);
  assert.throws(() => validateMcpServerName("has spaces"), /Use 1–64/);
});
