import assert from "node:assert/strict";
import test from "node:test";
import { Schema } from "effect";
import { Artifact, Command, Config, Connection, Credential, Event, FileSystem, Form, Goal, InstallationEvent, Integration, LLM, Location, LocationEvent, LspEvent, Mcp, McpEvent, ModelCompatibility, Money, Permission, PermissionV1, Plugin, Project, ProjectID, PromptInput, Provider, Pty, PtyTicket, Question, ServerEvent, SessionError, SessionID, SessionStats, SessionStatusEvent, SessionTransfer, SessionV1, Shell, Skill, TokenUsage, TuiEvent, UsageLimits, Vcs, VcsEvent, Worktree, WorktreeEvent, Workspace, WorkspaceID } from "../packages/schema/src/index.js";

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

test("filesystem, question and VCS contracts validate typed interaction data", () => {
  const prompt = Schema.decodeUnknownSync(Question.Prompt)({
    question: "Which test suite should run?",
    header: "Test suite",
    options: [{ label: "Unit", description: "Run unit tests" }],
    multiple: false,
  });
  assert.equal(prompt.options[0]?.label, "Unit");
  assert.equal(Schema.decodeUnknownSync(Question.Answer)(["Unit"])[0], "Unit");

  const entry = Schema.decodeUnknownSync(FileSystem.Entry)({ path: "src/index.ts", type: "file" });
  assert.equal(entry.path, "src/index.ts");
  assert.equal(Schema.decodeUnknownSync(Vcs.Mode)("working"), "working");
  assert.throws(() => Schema.decodeUnknownSync(Vcs.Mode)("staged"));
});

test("MCP, plugin and command schemas preserve integration configuration", () => {
  const config = Schema.decodeUnknownSync(Mcp.LocalConfig)({
    type: "local",
    command: ["npx", "-y", "example-mcp"],
    environment: { NODE_ENV: "test" },
    disabled: false,
  });
  assert.deepEqual(config.command, ["npx", "-y", "example-mcp"]);
  assert.equal(Schema.decodeUnknownSync(Mcp.Protocol)("auto"), "auto");

  const plugin = Schema.decodeUnknownSync(Plugin.Info)({
    source: { type: "builtin" },
    features: { server: true, tui: true },
    state: { status: "active" },
  });
  assert.equal(plugin.state.status, "active");
  assert.equal(Schema.decodeUnknownSync(Command.Info)({ name: "review", description: "Review changes" }).name, "review");
});

test("workspace, worktree and PTY schemas validate runtime lifecycle payloads", () => {
  assert.deepEqual(Schema.decodeUnknownSync(Workspace.DestroyResult)({ destroyed: true }), { destroyed: true });
  const worktree = Schema.decodeUnknownSync(Worktree.Info)({ directory: "/project/.worktrees/feature" });
  assert.equal(worktree.directory, "/project/.worktrees/feature");

  const ptyID = Pty.ID.create();
  const pty = Schema.decodeUnknownSync(Pty.Info)({
    id: ptyID,
    title: "Test shell",
    command: "bash",
    args: [],
    cwd: "/project",
    status: "running",
    pid: 123,
  });
  assert.equal(pty.id, ptyID);
  assert.equal(pty.status, "running");
});

test("artifact and usage-limit schemas preserve provider accounting boundaries", () => {
  const artifactID = Artifact.ID.create();
  assert.match(artifactID, /^art_/);
  assert.equal(Schema.decodeUnknownSync(Artifact.Capability)("static"), "static");
  const meter = Schema.decodeUnknownSync(UsageLimits.Meter)({
    percent: 25,
    limited: false,
    resetsAt: Date.now(),
  });
  assert.equal(meter.percent, 25);
  assert.throws(() => Schema.decodeUnknownSync(UsageLimits.Meter)({
    percent: 101,
    limited: false,
    resetsAt: Date.now(),
  }));
});

test("prompt-input and session-transfer schemas preserve structured context", () => {
  const input = Schema.decodeUnknownSync(PromptInput.Prompt)({
    text: "Inspect the repository",
    files: [],
    agents: [],
    skills: [],
  });
  assert.equal(input.text, "Inspect the repository");
  const now = Date.now();
  const transfer = Schema.decodeUnknownSync(SessionTransfer.Data)({
    info: {
      id: SessionID.create(),
      projectID: ProjectID.global,
      cost: Money.USD.zero,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: now, updated: now },
      location: { directory: "/project" },
    },
    messages: [],
  });
  assert.equal(transfer.messages.length, 0);
  assert.equal(transfer.info.projectID, ProjectID.global);
});

test("configuration schema accepts the default empty configuration and typed overrides", () => {
  const empty = Schema.decodeUnknownSync(Config.Info)({});
  assert.equal(empty.update, undefined);
  const configured = Schema.decodeUnknownSync(Config.Info)({
    model: { providerID: "openrouter", model: "anthropic/claude-sonnet-4" },
    default_agent: "build",
    update: "notify",
    permissions: [{ action: "read", resource: "*", effect: "allow" }],
    mcp: {},
    skills: [".agents/skills"],
  });
  assert.equal(configured.default_agent, "build");
  assert.equal(configured.update, "notify");
  assert.deepEqual(configured.skills, [".agents/skills"]);
});

test("goal and PTY ticket contracts validate runtime coordination payloads", () => {
  const goal = Schema.decodeUnknownSync(Goal.State)({
    id: "goal-1",
    objective: "Complete the OpenCode runtime migration",
    status: "active",
    rounds: 1,
    maxRounds: 10,
    boot: "boot-1",
    updatedAt: Date.now(),
  });
  assert.equal(goal.status, "active");
  assert.throws(() => Schema.decodeUnknownSync(Goal.Status)("running"));

  const ticket = Schema.decodeUnknownSync(PtyTicket.ConnectToken)({
    ticket: "single-use-ticket",
    expires_in: 30,
  });
  assert.equal(ticket.expires_in, 30);
  assert.throws(() => Schema.decodeUnknownSync(PtyTicket.ConnectToken)({
    ticket: "expired",
    expires_in: 0,
  }));
});

test("version-one permission and session schemas remain explicitly addressable", () => {
  assert.ok(PermissionV1);
  assert.ok(SessionV1);
});
