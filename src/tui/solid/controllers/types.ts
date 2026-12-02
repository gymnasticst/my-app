import type { CompletionState } from "./completion.js";

export interface QueuedPrompt {
  id: string;
  prompt: string;
  images: string[];
}

export type { CompletionState };
