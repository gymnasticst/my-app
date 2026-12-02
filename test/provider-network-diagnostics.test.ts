import assert from "node:assert/strict";
import test from "node:test";
import { OpenAIProvider } from "../src/core/providers/openai.js";
import { ProviderError } from "../src/core/providers/types.js";

test("model discovery exposes the underlying network failure", async () => {
  const cause = Object.assign(new Error("getaddrinfo ENOTFOUND api.example"), {
    code: "ENOTFOUND",
    syscall: "getaddrinfo",
    hostname: "api.example",
  });
  const provider = new OpenAIProvider({
    id: "mock",
    baseURL: "https://api.example/v1",
    apiKey: "test-secret",
    fetchImpl: async () => {
      throw new TypeError("fetch failed", { cause });
    },
  });

  await assert.rejects(provider.listModels(), (error: unknown) => {
    assert.ok(error instanceof ProviderError);
    assert.match(error.message, /could not reach https:\/\/api\.example\/v1/);
    assert.match(error.message, /ENOTFOUND/);
    assert.match(error.message, /getaddrinfo/);
    assert.match(error.message, /api\.example/);
    return true;
  });
});

test("model discovery preserves abort and timeout errors", async () => {
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  const provider = new OpenAIProvider({
    id: "mock",
    baseURL: "https://api.example/v1",
    fetchImpl: async () => {
      throw timeout;
    },
  });

  await assert.rejects(provider.listModels(), (error: unknown) => error === timeout);
});
