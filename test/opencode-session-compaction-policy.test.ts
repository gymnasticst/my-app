import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateCeiling,
  clipTranscript,
  inputWindow,
  oldestToDrop,
  recentStart,
  summaryRoom,
} from "../packages/core/src/session/compaction-policy.js";

test("input window uses the smaller input/context limit and falls back when one is unknown", () => {
  assert.equal(inputWindow({ context: 200_000, input: 128_000 }), 128_000);
  assert.equal(inputWindow({ context: 128_000, input: 200_000 }), 128_000);
  assert.equal(inputWindow({ context: 128_000 }), 128_000);
  assert.equal(inputWindow({ context: 0, input: 64_000 }), 64_000);
  assert.equal(inputWindow({ context: 0 }), 0);
});

test("automatic compaction ceiling honors explicit token and percentage buffers", () => {
  assert.equal(calculateCeiling({ context: 200_000 }, "20%"), 160_000);
  assert.equal(calculateCeiling({ context: 100_000 }, 12_000), 88_000);
  assert.equal(calculateCeiling({ context: 100_000 }, 100_000), 85_000);
  assert.equal(calculateCeiling({ context: 100_000 }, 120_000), 85_000);
  assert.equal(calculateCeiling({ context: 100_000 }), 85_000);
  assert.equal(calculateCeiling({ context: 32_000 }), 16_000);
  assert.equal(calculateCeiling({ context: 0 }), Number.POSITIVE_INFINITY);
});

test("summary room reserves up to sixteen thousand tokens for generated output", () => {
  assert.equal(summaryRoom({ context: 200_000 }), 184_000);
  assert.equal(summaryRoom({ context: 10_000 }), 0);
  assert.equal(summaryRoom({ context: 100_000 }, 8_000), 92_000);
  assert.equal(summaryRoom({ context: 100_000 }, 0), 100_000);
});

test("oldestToDrop retains the longest whole suffix within budget", () => {
  const entries = [{ size: 4 }, { size: 5 }, { size: 3 }];
  assert.equal(oldestToDrop(entries, (entry) => entry.size, 8), 1);
  assert.equal(oldestToDrop(entries, (entry) => entry.size, 3), 2);
  assert.equal(oldestToDrop(entries, (entry) => entry.size, 0), 3);
  assert.equal(oldestToDrop(entries, (entry) => entry.size, 20), 0);
});

test("recentStart keeps complete entries and prefers the latest exchange when all fit", () => {
  const entries = [
    { message: "old", text: "old exchange" },
    { message: "recent", text: "recent exchange" },
    { message: "last", text: "last reply" },
  ];
  const estimate = (text: string) => text.length;
  assert.equal(recentStart(entries, 15, 1, false, estimate), 2);
  assert.equal(recentStart(entries, 100, 1, false, estimate), 1);
  assert.equal(recentStart(entries, 100, -1, false, estimate), 3);
  assert.equal(recentStart(entries, 100, -1, true, estimate), 0);
  assert.equal(recentStart([], 100, -1, false, estimate), 0);
});

test("transcript clipping preserves both ends and Unicode code points", () => {
  assert.equal(clipTranscript("short", 8), "short");
  assert.equal(clipTranscript("abcdefghij", 6), "abc\n[… 4 characters omitted …]\n hij".replace("\n ", "\n"));
  assert.equal(clipTranscript("ab😀cd😀ef", 4), "ab\n[… 4 characters omitted …]\n😀ef");
  assert.throws(() => clipTranscript("text", 1), /maximum/);
});
