import assert from "node:assert/strict";
import test from "node:test";
import { Schema } from "effect";
import { Connection, Credential, Event, Form, Integration, LLM, Location, ModelCompatibility, Money, Permission, Project, ProjectID, Provider, SessionError, SessionID, Shell, Skill, TokenUsage, WorkspaceID } from "../packages/schema/src/index.js";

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

test("money and token usage schemas preserve OpenCode accounting fields", () => {
  assert.equal(Money.USD.zero, 0);
  const usage = Schema.decodeUnknownSync(TokenUsage.Info)({
    input: 2,
    output: 3,
    reasoning: 1,
    cache: { read: 4, write: 5 },
  });
  assert.equal(TokenUsage.total(usage), 15);
  assert.throws(() => Schema.decodeUnknownSync(TokenUsage.Info)({
    input: Number.NaN,
    output: 0,
    reasoning: 0,
    cache: { read: 0, write: 0 },
  }));
});

test("session error, shell and skill contracts decode their tagged data", () => {
  const error = Schema.decodeUnknownSync(SessionError.Error)({
    type: "provider_error",
    message: "Rate limited",
    status: 429,
    retryAfterMs: 1500,
  });
  assert.equal(error.status, 429);
  assert.equal(error.retryAfterMs, 1500);

  const shellID = Shell.ID.create();
  const shell = Schema.decodeUnknownSync(Shell.Info)({
    id: shellID,
    status: "running",
    command: "npm test",
    cwd: "/project",
    shell: "/bin/bash",
    file: "/tmp/ca-shell.log",
    metadata: { sessionID: "ses_test" },
    time: { started: Date.now() },
  });
  assert.equal(shell.id, shellID);
  assert.equal(shell.status, "running");

  const source = Schema.decodeUnknownSync(Skill.Source)({
    type: "directory",
    path: "/project/.agents/skills/review",
  });
  assert.equal(source.type, "directory");
});

test("model compatibility and LLM finish reasons retain upstream enums", () => {
  const compatibility = Schema.decodeUnknownSync(ModelCompatibility.Compatibility)({
    supportsPromptCacheKey: true,
    requireFinishReason: false,
    mediaInput: "assets",
  });
  assert.equal(compatibility.supportsPromptCacheKey, true);
  assert.equal(compatibility.mediaInput, "assets");
  assert.equal(Schema.decodeUnknownSync(LLM.FinishReason)("tool-calls"), "tool-calls");
  assert.throws(() => Schema.decodeUnknownSync(LLM.FinishReason)("finished"));
});

test("provider catalog and request settings retain OpenCode identifiers and options", () => {
  assert.equal(Provider.ID.openrouter, "openrouter");
  const info = Provider.Info.empty(Provider.ID.openrouter);
  assert.equal(info.name, "openrouter");
  assert.equal(info.activation, "auto");
  const settings = Schema.decodeUnknownSync(Provider.Settings)({
    timeout: 30000,
    transport: "websocket",
    customProviderOption: "preserved",
  });
  assert.equal(settings.timeout, 30000);
  assert.equal(settings.transport, "websocket");
  assert.equal(settings.customProviderOption, "preserved");
  assert.equal(Schema.decodeUnknownSync(Provider.Transport)("http"), "http");
});

test("integration authentication, credential and connection schemas stay aligned", () => {
  const integrationID = Schema.decodeUnknownSync(Integration.ID)("github");
  const credentialID = Credential.ID.create();
  const value = Schema.decodeUnknownSync(Credential.Value)({
    type: "key",
    key: "secret-value",
  });
  const connection = Schema.decodeUnknownSync(Connection.Info)({
    type: "credential",
    id: credentialID,
    label: "GitHub token",
    method: "key",
  });
  const method = Schema.decodeUnknownSync(Integration.Method)({
    type: "key",
    label: "API key",
  });
  const integration = Schema.decodeUnknownSync(Integration.Info)({
    id: integrationID,
    name: "GitHub",
    methods: [method],
    connections: [connection],
  });

  assert.equal(value.type, "key");
  assert.equal(integration.id, integrationID);
  assert.equal(integration.connections[0]?.id, credentialID);
  assert.equal(Integration.AttemptID.create().startsWith("con_"), true);
});

test("authentication forms validate typed fields and answer state", () => {
  const fields = Schema.decodeUnknownSync(Form.Fields)([
    { type: "string", key: "apiKey", title: "API key", required: true },
    { type: "boolean", key: "useProxy", default: false },
  ]);
  assert.equal(fields.length, 2);
  const state = Schema.decodeUnknownSync(Form.State)({
    status: "answered",
    answer: { apiKey: "token", useProxy: false },
  });
  assert.equal(state.status, "answered");
  assert.equal(Schema.decodeUnknownSync(Form.Value)(["a", "b"]).length, 2);
});
