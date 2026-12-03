/**
 * CodeAgent adaptation of the OpenCode event bus service boundary.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Durable publications now use the versioned SQLite aggregate log and can be
 * read back with a stable replay watermark. Live-follow subscriptions, location
 * routing, replay-to-live handoff and atomic domain projectors remain porting work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, PubSub, Schema, Stream } from "effect";
import { Event } from "../../schema/src/event.js";
import { EventLog } from "../../schema/src/event-log.js";
import * as DurableEventLog from "./event-log.js";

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
  /** Read a durable aggregate snapshot and its replay watermark. */
  readonly readLog: (input: { readonly aggregateID: string; readonly after?: number }) => Effect.Effect<DurableEventLog.ReadResult>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Bus") {}

export const layer = (options: DurableEventLog.Options = {}) => Layer.provide(
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const durableLog = yield* DurableEventLog.Service;
      const events = yield* PubSub.unbounded<Event.Payload>();

    const publish: Interface["publish"] = (definition, data, options) =>
      Effect.gen(function* () {
        const payload = (
          definition.durability === "durable"
            ? yield* durableLog.append(
                definition as Event.DurableDefinition,
                data as Event.Data<Event.DurableDefinition>,
                { ...(options?.id ? { id: options.id } : {}) },
              )
            : {
                id: options?.id ?? Event.ID.create(),
                created: Date.now(),
                type: definition.type,
                data: Schema.decodeUnknownSync(definition.data)(data),
                ...(options?.metadata ? { metadata: options.metadata } : {}),
              }
        ) as Event.Payload<typeof definition>;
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

      const readLog: Interface["readLog"] = (input) => durableLog.read(input);

      return Service.of({ publish, subscribe, readLog });
    }),
  ),
  DurableEventLog.layer(options),
);
