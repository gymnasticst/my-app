/**
 * CodeAgent adaptation of the OpenCode event bus service boundary.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * This first slice implements validated ephemeral delivery. Durable event logs,
 * aggregate sequencing, replay and location routing remain separate porting work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, PubSub, Schema, Stream } from "effect";
import { Event } from "../../schema/src/event.js";

export type Subscriber<D extends Event.Definition = Event.Definition> =
  (event: Event.Payload<D>) => Effect.Effect<void>;

export interface PublishOptions {
  readonly id?: Event.ID;
  readonly metadata?: Record<string, unknown>;
}

export interface Interface {
  readonly publish: <D extends Event.Definition>(
    definition: D,
    data: Event.Data<D>,
    options?: PublishOptions,
  ) => Effect.Effect<Event.Payload<D>>;
  readonly subscribe: <D extends Event.Definition>(
    definition: D,
  ) => Stream.Stream<Event.Payload<D>>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Bus") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* PubSub.unbounded<Event.Payload>();

    const publish: Interface["publish"] = (definition, data, options) =>
      Effect.gen(function* () {
        const payload = {
          id: options?.id ?? Event.ID.create(),
          created: Date.now(),
          type: definition.type,
          data: Schema.decodeUnknownSync(definition.data)(data),
          ...(options?.metadata ? { metadata: options.metadata } : {}),
        } as Event.Payload<typeof definition>;
        yield* PubSub.publish(events, payload);
        return payload;
      });

    const subscribe: Interface["subscribe"] = (definition) => {
      const filtered = Stream.filter(
        Stream.fromPubSub(events),
        (event) => event.type === definition.type,
      );
      return filtered as unknown as Stream.Stream<Event.Payload<typeof definition>>;
    };

    return Service.of({ publish, subscribe });
  }),
);
