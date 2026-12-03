/**
 * CodeAgent adaptation of the OpenCode event bus service boundary.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 * Durable publications use the versioned SQLite aggregate log, persist
 * location/metadata references, enforce strict owner policies and support scoped
 * location subscriptions. Full project/workspace routing and transactional
 * domain projectors remain porting work.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer, PubSub, Schema, Stream } from "effect";
import { Event } from "../../schema/src/event.js";
import { EventLog } from "../../schema/src/event-log.js";
import { Location } from "../../schema/src/location.js";
import * as DurableEventLog from "./event-log.js";

export type Subscriber<D extends Event.Definition = Event.Definition> =
  (event: Event.Payload<D>) => Effect.Effect<void>;

export interface PublishOptions {
  readonly id?: Event.ID;
  readonly metadata?: Record<string, unknown>;
  /** Skip append and publish an event already committed in the shared SQLite log. */
  readonly persisted?: boolean;
  readonly ownerID?: string;
  readonly strictOwner?: boolean;
  readonly location?: Location.Ref;
}

export interface PublishInput<D extends Event.Definition = Event.Definition> {
  readonly definition: D;
  readonly data: Event.Data<D>;
  readonly options?: PublishOptions;
}

export const routeEvent = (
  event: Event.Payload,
  sessions: Map<string, Location.Ref>,
): ReadonlyArray<Location.Ref> => {
  const data = event.data as { readonly sessionID?: string; readonly parentID?: string; readonly location?: Location.Ref };
  const sessionID = data.sessionID;
  if (!event.type.startsWith("session.") || !sessionID) return event.location ? [event.location] : [];
  const unique = (refs: ReadonlyArray<Location.Ref | undefined>) => {
    const result: Location.Ref[] = [];
    for (const ref of refs) {
      if (!ref) continue;
      if (result.some((item) => item.directory === ref.directory && item.workspaceID === ref.workspaceID)) continue;
      result.push(ref);
    }
    return result;
  };
  if (event.type === "session.created") {
    const location = event.location ?? data.location;
    if (location) sessions.set(sessionID, location);
    return unique([location]);
  }
  if (event.type === "session.moved") {
    const previous = sessions.get(sessionID);
    const next = data.location ?? event.location;
    if (next) sessions.set(sessionID, next);
    return unique([previous, next]);
  }
  if (event.type === "session.forked") {
    const inherited = sessions.get(data.parentID ?? "") ?? event.location;
    if (inherited) sessions.set(sessionID, inherited);
    return unique([event.location, inherited]);
  }
  const location = event.location ?? sessions.get(sessionID);
  if (location) sessions.set(sessionID, location);
  if (event.type === "session.deleted") sessions.delete(sessionID);
  return unique([location]);
};

export const matchesLocation = (
  event: Event.Payload,
  location: Location.Ref,
  routed: ReadonlyArray<Location.Ref> = event.location ? [event.location] : [],
): boolean =>
  routed.some((ref) => ref.directory === location.directory && ref.workspaceID === location.workspaceID);

export type LogItem = Event.Payload | EventLog.Synced;

export interface Interface {
  readonly publish: <D extends Event.Definition>(
    definition: D,
    data: Event.Data<D>,
    options?: PublishOptions,
  ) => Effect.Effect<Event.Payload<D>>;
  readonly publishAll: (items: ReadonlyArray<PublishInput>) => Effect.Effect<ReadonlyArray<Event.Payload>>;
  readonly subscribe: <D extends Event.Definition>(
    definition: D,
  ) => Stream.Stream<Event.Payload<D>>;
  readonly subscribeLocation: <D extends Event.Definition>(
    definition: D,
    location: Location.Ref,
  ) => Stream.Stream<Event.Payload<D>>;
  /** Durable ordered replay; follow subscribes before the snapshot and then tails committed events. */
  readonly log: (input: { readonly aggregateID: string; readonly after?: number; readonly follow?: boolean }) => Stream.Stream<LogItem>;
  /** Read a durable aggregate snapshot and its replay watermark. */
  readonly readLog: (input: { readonly aggregateID: string; readonly after?: number }) => Effect.Effect<DurableEventLog.ReadResult>;
  readonly claim: (aggregateID: string, ownerID: string) => Effect.Effect<void>;
  readonly release: (aggregateID: string, ownerID?: string) => Effect.Effect<boolean>;
  readonly owner: (aggregateID: string) => Effect.Effect<string | undefined>;
  readonly remove: (aggregateID: string) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Bus") {}

export const layer = (options: DurableEventLog.Options = {}) => Layer.provide(
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const durableLog = yield* DurableEventLog.Service;
      const events = yield* PubSub.unbounded<Event.Payload>();
      const durableWakes = new Map<string, Set<PubSub.PubSub<void>>>();
      const sessionLocations = new Map<string, Location.Ref>();
      const eventRoutes = new WeakMap<Event.Payload, ReadonlyArray<Location.Ref>>();
      const route = (event: Event.Payload) => eventRoutes.set(event, routeEvent(event, sessionLocations));

    const publish: Interface["publish"] = (definition, data, options) =>
      Effect.gen(function* () {
        const payload = (
          definition.durability === "durable"
            ? yield* Effect.gen(function* () {
                if (options?.persisted) {
                  if (!options.id) throw new Error("Publishing a committed durable event requires its event ID");
                  const existing = yield* durableLog.getByID(options.id);
                  if (!existing) throw new Error(`Committed durable event was not found: ${options.id}`);
                  if (existing.type !== definition.type) throw new Error(`Committed event type mismatch: expected ${definition.type}, got ${existing.type}`);
                  return existing;
                }
                return yield* durableLog.append(
                  definition as Event.DurableDefinition,
                  data as Event.Data<Event.DurableDefinition>,
                  { ...(options?.id ? { id: options.id } : {}), ...(options?.ownerID ? { ownerID: options.ownerID } : {}), ...(options?.strictOwner !== undefined ? { strictOwner: options.strictOwner } : {}), ...(options?.location ? { location: options.location } : {}), ...(options?.metadata ? { metadata: options.metadata } : {}) },
                );
              })
            : {
                id: options?.id ?? Event.ID.create(),
                created: Date.now(),
                type: definition.type,
                data: Schema.decodeUnknownSync(definition.data)(data),
                ...(options?.metadata ? { metadata: options.metadata } : {}),
                ...(options?.location ? { location: options.location } : {}),
              }
        ) as Event.Payload<typeof definition>;
        route(payload);
        if (definition.durability === "durable") {
          const aggregateID = (payload as Event.Payload<Event.DurableDefinition>).durable.aggregateID;
          yield* Effect.forEach(durableWakes.get(aggregateID) ?? [], (wake) => PubSub.publish(wake, undefined), { discard: true });
        }
        yield* PubSub.publish(events, payload);
        return payload;
      });

    const publishAll: Interface["publishAll"] = (items) =>
      Effect.gen(function* () {
        const existing = new Map<number, Event.Payload>();
        const durableItems: DurableEventLog.AppendBatchInput[] = [];
        const durableIndexes: number[] = [];
        for (const [index, item] of items.entries()) {
          if (item.definition.durability !== "durable") continue;
          if (item.options?.persisted) {
            if (!item.options.id) throw new Error("Publishing a committed durable event requires its event ID");
            const event = yield* durableLog.getByID(item.options.id);
            if (!event) throw new Error(`Committed durable event was not found: ${item.options.id}`);
            if (event.type !== item.definition.type) throw new Error(`Committed event type mismatch: expected ${item.definition.type}, got ${event.type}`);
            existing.set(index, event);
            continue;
          }
          durableIndexes.push(index);
          durableItems.push({
            definition: item.definition as Event.DurableDefinition,
            data: item.data,
            options: item.options,
          });
        }
        const committed = yield* durableLog.appendBatch(durableItems);
        let cursor = 0;
        const payloads = items.map((item, index) => {
          if (item.definition.durability === "durable") {
            const event = existing.get(index) ?? committed[cursor++];
            if (!event) throw new Error("Durable event batch result is incomplete");
            return event;
          }
          return {
            id: item.options?.id ?? Event.ID.create(),
            created: Date.now(),
            type: item.definition.type,
            data: Schema.decodeUnknownSync(item.definition.data)(item.data),
            ...(item.options?.metadata ? { metadata: item.options.metadata } : {}),
            ...(item.options?.location ? { location: item.options.location } : {}),
          } as Event.Payload;
        });
        for (const payload of payloads) {
          route(payload);
          if ("durable" in payload && payload.durable) {
            yield* Effect.forEach(durableWakes.get(payload.durable.aggregateID) ?? [], (wake) => PubSub.publish(wake, undefined), { discard: true });
          }
          yield* PubSub.publish(events, payload);
        }
        return payloads;
      });

    const subscribe: Interface["subscribe"] = (definition) => {
      const filtered = Stream.filter(
        Stream.fromPubSub(events),
        (event) => event.type === definition.type,
      );
      return filtered as unknown as Stream.Stream<Event.Payload<typeof definition>>;
    };

      const subscribeLocation: Interface["subscribeLocation"] = (definition, location) =>
        Stream.filter(
          Stream.fromPubSub(events),
          (event) => event.type === definition.type && matchesLocation(event, location, eventRoutes.get(event)),
        ) as unknown as Stream.Stream<Event.Payload<typeof definition>>;

      const readLog: Interface["readLog"] = (input) =>
        Effect.map(durableLog.read(input), (result) => {
          for (const event of result.events) route(event);
          return result;
        });
      const claim: Interface["claim"] = (aggregateID, ownerID) => durableLog.claim(aggregateID, ownerID);
      const release: Interface["release"] = (aggregateID, ownerID) => durableLog.release(aggregateID, ownerID);
      const owner: Interface["owner"] = (aggregateID) => durableLog.owner(aggregateID);
      const remove: Interface["remove"] = (aggregateID) =>
        Effect.gen(function* () {
          yield* durableLog.remove(aggregateID);
          sessionLocations.delete(aggregateID);
          yield* Effect.forEach(durableWakes.get(aggregateID) ?? [], (wake) => PubSub.publish(wake, undefined), { discard: true });
        });

      const subscribeDurable = (aggregateID: string) =>
        Effect.gen(function* () {
          const wake = yield* PubSub.sliding<void>(1);
          const subscription = yield* PubSub.subscribe(wake);
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              const subscribers = durableWakes.get(aggregateID) ?? new Set<PubSub.PubSub<void>>();
              subscribers.add(wake);
              durableWakes.set(aggregateID, subscribers);
            }),
            () =>
              Effect.sync(() => {
                const subscribers = durableWakes.get(aggregateID);
                subscribers?.delete(wake);
                if (subscribers?.size === 0) durableWakes.delete(aggregateID);
              }).pipe(Effect.andThen(PubSub.shutdown(wake))),
          );
          return subscription;
        });

      const log: Interface["log"] = (input) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = input.follow ? yield* subscribeDurable(input.aggregateID) : undefined;
            const replay = yield* durableLog.read(input);
            for (const event of replay.events) route(event);
            const watermark = replay.synced.seq ?? -1;
            let sequence = watermark;
            const initial = Stream.fromIterable([...replay.events, replay.synced] as LogItem[]);
            if (!subscription) return initial;
            const live = Stream.fromSubscription(subscription).pipe(
              Stream.mapEffect(() => durableLog.read({ aggregateID: input.aggregateID, after: sequence })),
              Stream.flatMap((result) => {
                sequence = result.synced.seq ?? sequence;
                return Stream.fromIterable(result.events);
              }),
            );
            return Stream.concat(initial, live);
          }),
        );

      return Service.of({ publish, publishAll, subscribe, subscribeLocation, log, readLog, claim, release, owner, remove });
    }),
  ),
  DurableEventLog.layer(options),
);
