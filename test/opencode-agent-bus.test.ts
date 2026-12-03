import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Deferred, Effect, Fiber, Stream } from "effect";
import * as AgentDomain from "../packages/core/src/agent.js";
import * as BusDomain from "../packages/core/src/bus.js";
import { Agent as AgentSchema } from "../packages/schema/src/agent.js";

test("event bus publishes validated ephemeral events with event identity", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const event = yield* bus.publish(AgentSchema.Event.Updated, {});
    assert.equal(event.type, "agent.updated");
    assert.equal(event.id.startsWith("evt_"), true);
    assert.deepEqual(event.data, {});
  });

  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});

test("agent service resolves defaults and prioritizes configured agent", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const service = yield* AgentDomain.Service;
    const reviewer = AgentDomain.ID.make("reviewer");

    yield* service.transform((editor) => editor.update(reviewer, (agent) => {
      agent.name = AgentDomain.Name.make("Reviewer");
    }));
    yield* service.transform((editor) => editor.update(AgentDomain.defaultID, (agent) => {
      agent.name = AgentDomain.Name.make("Build");
    }));

    const defaultSelection = yield* service.select();
    assert.equal(defaultSelection.id, AgentDomain.defaultID);

    yield* service.transform((editor) => editor.default(reviewer));
    const selected = yield* service.select();
    assert.equal(selected.id, reviewer);

    const resolved = yield* service.resolve("reviewer");
    assert.equal(resolved?.name, "Reviewer");

    const list = yield* service.list();
    assert.equal(list[0]?.id, reviewer);
  }));

  await Effect.runPromise(Effect.provide(program, AgentDomain.live));
});

test("agent selection skips hidden configured defaults", async () => {
  const program = Effect.scoped(Effect.gen(function* () {
    const service = yield* AgentDomain.Service;
    const hidden = AgentDomain.ID.make("hidden-agent");

    yield* service.transform((editor) => editor.update(AgentDomain.defaultID, () => undefined));
    yield* service.transform((editor) => editor.update(hidden, (agent) => {
      agent.hidden = true;
    }));
    yield* service.transform((editor) => editor.default(hidden));

    const selected = yield* service.select();
    assert.equal(selected.id, AgentDomain.defaultID);
  }));

  await Effect.runPromise(Effect.provide(program, AgentDomain.live));
});

import { SessionID } from "../packages/schema/src/session-id.js";
import { SessionEvent } from "../packages/schema/src/session-event.js";
import { Location } from "../packages/schema/src/location.js";
import { Schema } from "effect";

test("event bus persists durable publications and exposes an ordered replay snapshot", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const sessionID = SessionID.create();
    const first = yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "One" });
    const second = yield* bus.publish(SessionEvent.Execution.Started, { sessionID });

    assert.equal(first.durable.seq, 0);
    assert.equal(second.durable.seq, 1);
    const replay = yield* bus.readLog({ aggregateID: sessionID });
    assert.deepEqual(replay.events.map((event) => event.type), [
      SessionEvent.Renamed.type,
      SessionEvent.Execution.Started.type,
    ]);
    assert.deepEqual(replay.events.map((event) => event.durable.seq), [0, 1]);
    assert.equal(replay.synced.type, "log.synced");
    assert.equal(replay.synced.seq, 1);
  });

  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});

test("bus durable log survives service-layer restart when configured with a database path", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-bus-restart-"));
  const path = join(directory, "bus.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sessionID = SessionID.create();

  const publish = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "Durable across restart" });
  });
  await Effect.runPromise(Effect.provide(publish, BusDomain.layer({ path })));

  const replay = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const result = yield* bus.readLog({ aggregateID: sessionID });
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0]?.data.title, "Durable across restart");
    assert.equal(result.synced.seq, 0);
  });
  await Effect.runPromise(Effect.provide(replay, BusDomain.layer({ path })));
});

test("bus log replays to a synced watermark and then follows live durable events", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const sessionID = SessionID.create();
    yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "Before subscribe" });

    const synced = yield* Deferred.make<void>();
    const items: Array<{ readonly type: string; readonly seq?: number; readonly durable?: { readonly seq: number } }> = [];
    const stream = bus.log({ aggregateID: sessionID, follow: true }).pipe(
      Stream.tap((item) => item.type === "log.synced" ? Deferred.succeed(synced, undefined) : Effect.void),
      Stream.tap((item) => Effect.sync(() => { items.push(item); })),
      Stream.take(3),
    );
    const fiber = yield* Effect.forkChild(Stream.runDrain(stream));
    yield* Deferred.await(synced);
    yield* bus.publish(SessionEvent.Execution.Started, { sessionID });
    yield* Fiber.join(fiber);
    assert.deepEqual(items.map((item) => item.type), [
      SessionEvent.Renamed.type,
      "log.synced",
      SessionEvent.Execution.Started.type,
    ]);
    assert.equal(items[1]?.type === "log.synced" ? items[1].seq : undefined, 0);
    assert.equal(items[2]?.type === SessionEvent.Execution.Started.type ? items[2].durable.seq : undefined, 1);
  });

  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});

test("bus publishAll commits durable batches atomically with independent aggregate sequences", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const firstSession = SessionID.create();
    const secondSession = SessionID.create();
    const published = yield* bus.publishAll([
      { definition: SessionEvent.Renamed, data: { sessionID: firstSession, title: "First" } },
      { definition: SessionEvent.Execution.Started, data: { sessionID: firstSession } },
      { definition: SessionEvent.Renamed, data: { sessionID: secondSession, title: "Other aggregate" } },
    ]);
    assert.deepEqual(published.map((event) => event.durable?.seq), [0, 1, 0]);
    const firstLog = yield* bus.readLog({ aggregateID: firstSession });
    const secondLog = yield* bus.readLog({ aggregateID: secondSession });
    assert.equal(firstLog.events.length, 2);
    assert.equal(secondLog.events.length, 1);
  });
  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});

test("bus publishAll rolls back every durable append when one event fails validation", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const sessionID = SessionID.create();
    const failed = yield* Effect.exit(bus.publishAll([
      { definition: SessionEvent.Renamed, data: { sessionID, title: "Must roll back" } },
      { definition: SessionEvent.Execution.Started, data: {} as never },
    ]));
    assert.equal(failed._tag, "Failure");
    const log = yield* bus.readLog({ aggregateID: sessionID });
    assert.equal(log.events.length, 0);
    assert.equal(log.synced.seq, undefined);
  });
  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});

test("bus enforces aggregate ownership and removes event history with its sequence", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const sessionID = SessionID.create();
    yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "Owned" });
    yield* bus.claim(sessionID, "worker-a");
    assert.equal(yield* bus.owner(sessionID), "worker-a");

    const conflict = yield* Effect.exit(bus.claim(sessionID, "worker-b"));
    assert.equal(conflict._tag, "Failure");
    assert.equal(yield* bus.release(sessionID, "worker-b"), false);
    assert.equal(yield* bus.owner(sessionID), "worker-a");
    assert.equal(yield* bus.release(sessionID, "worker-a"), true);
    yield* bus.claim(sessionID, "worker-b");

    yield* bus.remove(sessionID);
    assert.equal(yield* bus.owner(sessionID), undefined);
    assert.equal(yield* bus.readLog({ aggregateID: sessionID }).pipe(Effect.map((result) => result.events.length)), 0);
    yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "Recreated" });
    const replay = yield* bus.readLog({ aggregateID: sessionID });
    assert.equal(replay.events.length, 1);
    assert.equal(replay.events[0]?.durable.seq, 0);
  });
  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});

test("bus enforces strict owner identity for single and batched durable appends", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const sessionID = SessionID.create();
    yield* bus.claim(sessionID, "owner-a");

    yield* bus.publish(
      SessionEvent.Renamed,
      { sessionID, title: "Owned append" },
      { ownerID: "owner-a", strictOwner: true },
    );
    const rejected = yield* Effect.exit(bus.publish(
      SessionEvent.Execution.Started,
      { sessionID },
      { ownerID: "owner-b", strictOwner: true },
    ));
    assert.equal(rejected._tag, "Failure");

    const batchRejected = yield* Effect.exit(bus.publishAll([
      {
        definition: SessionEvent.Execution.Started,
        data: { sessionID },
        options: { ownerID: "owner-a", strictOwner: true },
      },
      {
        definition: SessionEvent.Renamed,
        data: { sessionID, title: "Wrong owner" },
        options: { ownerID: "owner-b", strictOwner: true },
      },
    ]));
    assert.equal(batchRejected._tag, "Failure");

    const log = yield* bus.readLog({ aggregateID: sessionID });
    assert.equal(log.events.length, 1);
    assert.equal(log.events[0]?.type, SessionEvent.Renamed.type);
    assert.equal(log.synced.seq, 0);
  });
  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});

test("bus location subscriptions deliver only events for the exact location reference", async () => {
  const program = Effect.gen(function* () {
    const bus = yield* BusDomain.Service;
    const sessionID = SessionID.create();
    const locationA = Schema.decodeUnknownSync(Location.Ref)({ directory: "/tmp/codeagent-location-a" });
    const locationB = Schema.decodeUnknownSync(Location.Ref)({ directory: "/tmp/codeagent-location-b" });
    const received: Array<{ readonly type: string; readonly location?: Location.Ref }> = [];

    const stream = bus.subscribeLocation(SessionEvent.Renamed, locationA).pipe(
      Stream.tap((event) => Effect.sync(() => { received.push(event); })),
      Stream.take(1),
    );
    const fiber = yield* Effect.forkChild(Stream.runDrain(stream));
    yield* Effect.yieldNow;
    yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "Other location" }, { location: locationB });
    yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "Target location" }, { location: locationA });
    yield* Fiber.join(fiber);

    assert.equal(received.length, 1);
    assert.equal(received[0]?.location?.directory, locationA.directory);
  });
  await Effect.runPromise(Effect.provide(program, BusDomain.layer()));
});
