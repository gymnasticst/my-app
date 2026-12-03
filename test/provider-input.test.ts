import assert from "node:assert/strict";
import test from "node:test";
import { printableKeyCharacter, sanitizePastedSecret } from "../src/tui/solid/controllers/provider-input.js";

test("secret paste removes line breaks but preserves ordinary characters", () => {
  assert.equal(sanitizePastedSecret("sk-live-rn-123\\r\\nnext-line"), "sk-live-rn-123next-line");
  assert.equal(sanitizePastedSecret("abc\\\\def/ghi+JKL"), "abc\\\\def/ghi+JKL");
  assert.equal(sanitizePastedSecret(""), "");
});

test("printable provider input accepts OpenTUI sequence and key-name event formats", () => {
  assert.equal(printableKeyCharacter({ name: "a", sequence: "" }), "a");
  assert.equal(printableKeyCharacter({ name: "space", sequence: "" }), " ");
  assert.equal(printableKeyCharacter({ name: "z", sequence: "z" }), "z");
  assert.equal(printableKeyCharacter({ name: "1", sequence: "1" }), "1");
  assert.equal(printableKeyCharacter({ name: "return", sequence: "\\r" }), "");
  assert.equal(printableKeyCharacter({ name: "tab", sequence: "\\t" }), "");
});

test("printable provider input never converts modified shortcuts to field text", () => {
  assert.equal(printableKeyCharacter({ name: "u", sequence: "u", ctrl: true }), "");
  assert.equal(printableKeyCharacter({ name: "c", sequence: "c", meta: true }), "");
  assert.equal(printableKeyCharacter({ name: "x", sequence: "x", super: true }), "");
  assert.equal(printableKeyCharacter({ name: "y", sequence: "y", option: true }), "");
});
