import assert from "node:assert/strict";
import test from "node:test";
import { CHARS_PER_TOKEN, estimate } from "../packages/core/src/util/token.js";

test("token estimate uses the OpenCode four-character approximation", () => {
  assert.equal(CHARS_PER_TOKEN, 4);
  assert.equal(estimate(""), 0);
  assert.equal(estimate("1234"), 1);
  assert.equal(estimate("123456"), 2);
  assert.equal(estimate("12345678"), 2);
});

test("token estimate rounds and never returns a negative count", () => {
  assert.equal(estimate("abc"), 1);
  assert.equal(estimate("a"), 0);
  assert.equal(estimate("😀😀"), 1);
  assert.equal(estimate("x".repeat(10_000)), 2_500);
});
