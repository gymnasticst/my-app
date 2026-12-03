/**
 * Adapted from OpenCode packages/core/src/util/token.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
export const CHARS_PER_TOKEN = 4;

/** Conservative, tokenizer-independent estimate used for context budgeting. */
export const estimate = (input: string): number =>
  Math.max(0, Math.round(input.length / CHARS_PER_TOKEN));
