import type { CompletionState } from "./completion.js";

export interface QueuedPrompt {
  prompt: string;
  images: string[];
}

export type { CompletionState };
