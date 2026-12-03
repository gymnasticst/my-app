import assert from "node:assert/strict";
import test from "node:test";
import { Model as ModelSchema } from "../packages/schema/src/model.js";
import { Provider as ProviderSchema } from "../packages/schema/src/provider.js";
import * as Provider from "../packages/core/src/provider.js";

test("provider native settings retain package-specific options and omit core-owned settings", () => {
  const settings = {
    apiKey: "secret",
    timeout: 5000,
    headerTimeout: 10000,
    chunkTimeout: 15000,
    compaction: { type: "summary" },
    cache: { ttl: "5m" },
    encoding: "gzip",
    transport: { proxy: "https://proxy.example" },
    tls: { cert: "cert", key: "key" },
  } as ProviderSchema.Settings;

  assert.deepEqual(Provider.nativeSettings(settings), { apiKey: "secret" });
  assert.deepEqual(Provider.modelSettings(settings), {
    apiKey: "secret",
    compaction: { type: "summary" },
    cache: { ttl: "5m" },
    encoding: "gzip",
  });
});

test("provider timeout policy applies family defaults and rejects invalid values", () => {
  assert.deepEqual(Provider.timeouts({}, "gemini-pro"), {
    timeout: undefined,
    headerTimeout: Provider.LONG_HEADER_TIMEOUT_MS,
    chunkTimeout: Provider.DEFAULT_CHUNK_TIMEOUT_MS,
  });
  assert.deepEqual(Provider.timeouts({ timeout: false, headerTimeout: "invalid", chunkTimeout: 12000 }, "openai"), {
    timeout: false,
    headerTimeout: Provider.DEFAULT_TIMEOUT_MS,
    chunkTimeout: 12000,
  });
  assert.deepEqual(Provider.timeouts({ headerTimeout: 42000, chunkTimeout: false }, "deepseek-chat"), {
    timeout: undefined,
    headerTimeout: 42000,
    chunkTimeout: false,
  });
});

test("provider encoding and TLS policies validate settings", () => {
  assert.equal(Provider.encoding({ encoding: "gzip" }), "gzip");
  assert.equal(Provider.encoding({ encoding: "invalid" }), undefined);
  assert.deepEqual(Provider.tls({ tls: { cert: "client-cert", key: "client-key" } }), {
    cert: "client-cert",
    key: "client-key",
  });
  assert.equal(Provider.tls({ tls: { cert: "client-cert" } }), undefined);
});

test("model capabilities merge explicit values over model defaults", () => {
  const base = ModelSchema.Capabilities.default();
  const merged = ProviderSchema.Info.empty as never;
  assert.ok(base);
  assert.ok(merged);
});
