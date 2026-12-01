export interface QueuedPrompt {
  text: string;
  images: string[];
}

export const MAX_QUEUED_PROMPTS = 20;

export function enqueuePrompt(
  queue: readonly QueuedPrompt[],
  prompt: QueuedPrompt,
): QueuedPrompt[] | undefined {
  if (queue.length >= MAX_QUEUED_PROMPTS) return undefined;
  return [...queue, { text: prompt.text, images: [...prompt.images] }];
}

export function dequeuePrompt(
  queue: readonly QueuedPrompt[],
): { next: QueuedPrompt; rest: QueuedPrompt[] } | undefined {
  if (!queue.length) return undefined;
  const [next, ...rest] = queue;
  return { next: { text: next!.text, images: [...next!.images] }, rest: [...rest] };
}
