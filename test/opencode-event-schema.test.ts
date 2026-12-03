import assert from "node:assert/strict";
import test from "node:test";
import { Schema } from "effect";
import { Event, Location, Permission, Project, ProjectID, SessionID, WorkspaceID } from "../packages/schema/src/index.js";

const SessionCreatedV1 = Event.durable({
  type: "session.created",
  durable: { version: 1, aggregate: "sessionID" },
  schema: {
    sessionID: Schema.String,
    title: Schema.String,
  },
});

const SessionCreatedV2 = Event.durable({
  type: "session.created",
  durable: { version: 2, aggregate: "sessionID" },
  schema: {
    sessionID: Schema.String,
    title: Schema.String,
    source: Schema.String,
  },
});

const SessionCreatedV1Duplicate = Event.durable({
  type: "session.created",
  durable: { version: 1, aggregate: "sessionID" },
  schema: {
    sessionID: Schema.String,
    title: Schema.String,
  },
});

const ProviderUpdated = Event.ephemeral({
  type: "provider.updated",
  schema: { providerID: Schema.String },
});

test("durable event definitions decode typed envelopes and payloads", () => {
  const decoded = Schema.decodeUnknownSync(SessionCreatedV1)({
    id: Event.ID.create(),
    created: Date.now(),
    type: "session.created",
    durable: { aggregateID: "ses_01", seq: 0, version: 1 },
    data: { sessionID: "ses_01", title: "First session" },
  });

  assert.equal(decoded.type, "session.created");
  assert.equal(decoded.durable.aggregateID, "ses_01");
  assert.equal(decoded.durable.version, 1);
  assert.deepEqual(decoded.data, { sessionID: "ses_01", title: "First session" });
});

test("durable event schema rejects invalid sequence numbers and aggregate payloads", () => {
  const decode = Schema.decodeUnknownSync(SessionCreatedV1);
  const valid = {
    id: Event.ID.create(),
    created: Date.now(),
    type: "session.created",
    durable: { aggregateID: "ses_01", seq: -1, version: 1 },
    data: { sessionID: "ses_01", title: "First session" },
  };

  assert.throws(() => decode(valid));
  assert.throws(() => decode({
    ...valid,
    durable: { aggregateID: "ses_01", seq: 0, version: 1 },
    data: { title: "Missing aggregate ID" },
  }));
});

test("event inventory selects the newest durable version and keeps ephemeral definitions separate", () => {
  const inventory = Event.inventory(SessionCreatedV1, SessionCreatedV2, ProviderUpdated);
  const latest = Event.latest(inventory);
  const durable = Event.durableMap(inventory);

  assert.equal(latest.get("session.created"), SessionCreatedV2);
  assert.equal(latest.get("provider.updated"), ProviderUpdated);
  assert.equal(durable.size, 2);
  assert.equal(durable.get("session.created.1"), SessionCreatedV1);
  assert.equal(durable.get("session.created.2"), SessionCreatedV2);
  assert.equal(durable.has("provider.updated.1"), false);
});

test("event inventory rejects duplicate latest definitions", () => {
  assert.throws(() => Event.latest([SessionCreatedV1, SessionCreatedV1Duplicate]), /Duplicate latest event definition/);
});

test("session identifiers use OpenCode's prefixed descending identifiers", () => {
  const first = SessionID.create();
  const second = SessionID.create();
  assert.match(first, /^ses_/);
  assert.match(second, /^ses_/);
  assert.ok(first >= second);
});

test("location references validate OpenCode project and workspace identifiers", () => {
  const workspaceID = WorkspaceID.create();
  const location = Schema.decodeUnknownSync(Location.Ref)({
    directory: "/project",
    workspaceID,
  });

  assert.equal(ProjectID.global, "global");
  assert.equal(location.directory, "/project");
  assert.equal(location.workspaceID, workspaceID);
  assert.equal(WorkspaceID.ascending(workspaceID), workspaceID);
  assert.throws(() => Schema.decodeUnknownSync(WorkspaceID)("invalid"));
});

test("project schema validates canonical location and lifecycle timestamps", () => {
  const project = Schema.decodeUnknownSync(Project.Info)({
    id: ProjectID.global,
    canonical: "/project",
    time: { created: 0, updated: 10, active: 20 },
    sandboxes: [],
  });

  assert.equal(project.id, "global");
  assert.equal(project.canonical, "/project");
  assert.deepEqual(project.time, { created: 0, updated: 10, active: 20 });
  assert.deepEqual(project.sandboxes, []);
  assert.throws(() => Schema.decodeUnknownSync(Project.Info)({
    id: ProjectID.global,
    canonical: "/project",
    time: { created: -1, updated: 0, active: 0 },
    sandboxes: [],
  }));
});

test("permission request, replies and rulesets use OpenCode's typed contract", () => {
  const sessionID = SessionID.create();
  const request = Schema.decodeUnknownSync(Permission.Request)({
    id: Permission.ID.create(),
    sessionID,
    action: "file.write",
    resources: ["/project/src/index.ts"],
    message: "Write a file",
  });

  assert.equal(request.sessionID, sessionID);
  assert.deepEqual(request.resources, ["/project/src/index.ts"]);
  assert.equal(Schema.decodeUnknownSync(Permission.Reply)("always"), "always");
  assert.deepEqual(Schema.decodeUnknownSync(Permission.Ruleset)([
    { action: "read", resource: "*", effect: "allow" },
    { action: "write", resource: "*.env", effect: "ask" },
  ]), [
    { action: "read", resource: "*", effect: "allow" },
    { action: "write", resource: "*.env", effect: "ask" },
  ]);
  assert.throws(() => Schema.decodeUnknownSync(Permission.Reply)("approve"));
});
