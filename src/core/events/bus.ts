/**
 * Synchronous typed event fan-out.
 *
 * Event delivery uses a snapshot so listeners may subscribe/unsubscribe while an
 * event is being dispatched without changing the current delivery set.
 */
export class EventBus<Event> {
  private readonly listeners = new Set<(event: Event) => void>();
  private closed = false;

  constructor(private readonly onListenerError: (error: unknown) => void = () => undefined) {}

  subscribe(listener: (event: Event) => void): () => void {
    if (this.closed) throw new Error("Cannot subscribe to a closed event bus.");
    this.listeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      this.listeners.delete(listener);
    };
  }

  publish(event: Event): void {
    if (this.closed) return;
    for (const listener of [...this.listeners]) {
      if (!this.listeners.has(listener)) continue;
      try {
        listener(event);
      } catch (error) {
        try {
          this.onListenerError(error);
        } catch {
          // Error reporting must not break delivery to other subscribers.
        }
      }
    }
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }
}
