import assert from "node:assert/strict";
import test from "node:test";
import { sanitizePastedSecret } from "../src/tui/solid/controllers/provider-input.js";

test("secret paste removes line breaks but preserves ordinary characters", () => {
  assert.equal(sanitizePastedSecret("sk-live-rn-123\r\nnext-line"), "sk-live-rn-123next-line");
  assert.equal(sanitizePastedSecret("abc\\def/ghi+JKL"), "abc\\def/ghi+JKL");
  assert.equal(sanitizePastedSecret(""), "");
});
