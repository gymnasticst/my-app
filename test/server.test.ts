import assert from "node:assert/strict";
import test from "node:test";
import { startServer, type RunningServer } from "../src/server/api.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION } from "../src/brand.js";
import { finishChunk, mockConfig, openSse, sseDone, startMockProvider, tempProject, textChunk } from "./helpers.js";

test("serve: headless API authenticates, runs a prompt and lists sessions", async (t) => {
  const project = tempProject({
    "package.json": '{"name":"fixture"}\n',
    ".ca/commands/review.md": "---\ndescription: Review the current changes\n---\nReview the current diff and identify risks.\n",
    ".ca/skills/review/SKILL.md": "---\nname: review\ndescription: Review project changes\n---\nApply the review checklist carefully.\n",
  });
  t.after(() => project.cleanup());
  const provider = await startMockProvider((request, res) => {
    openSse(res);
    const messages = Array.isArray(request.body?.messages) ? request.body.messages : [];
    const prompt = String(messages.find((message: any) => message.role === "user")?.content ?? "");
    res.write(textChunk(`echo:${prompt.replace(/^echo:/, "")}`));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());

  const store = new SessionStore(":memory:");
  const snapshots = new SnapshotStore(store);
  const config = ConfigSchema.parse(mockConfig(provider.baseURL));
  let server: RunningServer | undefined;
  t.after(async () => {
    await server?.close();
    store.close();
  });
  server = await startServer({ directory: project.directory, port: 0, token: "s3cret", config, store, autoApprove: true });

  const unauthorized = await fetch(`${server.url}/health`);
  assert.equal(unauthorized.status, 401);

  const auth = { authorization: "Bearer s3cret" };
  const health = await fetch(`${server.url}/health`, { headers: auth });
  assert.equal(health.status, 200);
  const healthBody = (await health.json()) as { status: string; version: string };
  assert.equal(healthBody.status, "ok");
  assert.equal(healthBody.version, VERSION);

  const models = await fetch(`${server.url}/models`, { headers: auth });
  assert.equal(models.status, 200);
  const modelsBody = (await models.json()) as { default: string; models: Array<{ ref: string; attachment: boolean }> };
  assert.equal(modelsBody.default, "mock/mock-1");
  assert.equal(modelsBody.models[0]?.ref, "mock/mock-1");
  assert.equal(modelsBody.models[0]?.attachment, true);

  const protocolProviders = await fetch(`${server.url}/api/provider`, { headers: auth });
  assert.equal(protocolProviders.status, 200);
  const protocolProvidersBody = await protocolProviders.json() as { location: { directory: string }; data: Array<{ id: string; package: string; settings?: Record<string, unknown> }> };
  assert.equal(protocolProvidersBody.location.directory, project.directory);
  assert.ok(protocolProvidersBody.data.some((provider) => provider.id === "mock"));
  assert.ok(protocolProvidersBody.data.every((provider) => !JSON.stringify(provider).includes("test-key")));

  const protocolProvider = await fetch(`${server.url}/api/provider/mock`, { headers: auth });
  assert.equal(protocolProvider.status, 200);
  const protocolProviderBody = await protocolProvider.json() as { data: { id: string; package: string } };
  assert.equal(protocolProviderBody.data.id, "mock");
  assert.equal(protocolProviderBody.data.package, "@opencode/ai/providers/openai-compatible");

  const protocolAgents = await fetch(`${server.url}/api/agent`, { headers: auth });
  assert.equal(protocolAgents.status, 200);
  const protocolAgentsBody = await protocolAgents.json() as { location: { directory: string }; data: Array<{ id: string; mode: string; hidden: boolean; request: { settings: object; headers: object; body: object }; permissions: Array<{ action: string; resource: string; effect: string }> }> };
  assert.equal(protocolAgentsBody.location.directory, project.directory);
  assert.ok(protocolAgentsBody.data.some((agent) => agent.id === "build" && agent.mode === "primary"));
  const planAgent = protocolAgentsBody.data.find((agent) => agent.id === "plan");
  assert.ok(planAgent);
  assert.equal(planAgent.hidden, false);
  assert.ok(planAgent.permissions.some((rule) => rule.action === "edit" && rule.effect === "deny"));

  const protocolAgent = await fetch(`${server.url}/api/agent/build`, { headers: auth });
  assert.equal(protocolAgent.status, 200);
  const protocolAgentBody = await protocolAgent.json() as { data: { id: string; request: { settings: object; headers: object; body: object } } };
  assert.equal(protocolAgentBody.data.id, "build");
  assert.deepEqual(protocolAgentBody.data.request, { settings: {}, headers: {}, body: {} });

  const missingProtocolAgent = await fetch(`${server.url}/api/agent/not-real`, { headers: auth });
  assert.equal(missingProtocolAgent.status, 404);

  const protocolModels = await fetch(`${server.url}/api/model`, { headers: auth });
  assert.equal(protocolModels.status, 200);
  const protocolModelsBody = await protocolModels.json() as { location: { directory: string }; data: Array<{ id: string; providerID: string; capabilities: { tools: boolean; input: string[] }; limit: { context: number; output: number } }> };
  const protocolModel = protocolModelsBody.data.find((model) => model.id === "mock-1" && model.providerID === "mock");
  assert.ok(protocolModel);
  assert.equal(protocolModel.capabilities.tools, true);
  assert.ok(protocolModel.capabilities.input.includes("image"));
  assert.equal(protocolModel.limit.context, 8192);

  const protocolDefaultModel = await fetch(`${server.url}/api/model/default`, { headers: auth });
  assert.equal(protocolDefaultModel.status, 200);
  const protocolDefaultModelBody = await protocolDefaultModel.json() as { data: { id: string; providerID: string } | null };
  assert.deepEqual(protocolDefaultModelBody.data, { ...protocolModel, id: "mock-1", providerID: "mock" });

  const run = await fetch(`${server.url}/run`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ prompt: "hello headless", stream: false }),
  });
  assert.equal(run.status, 200);
  const result = (await run.json()) as { sessionId: string; text: string; error?: string };
  assert.equal(result.error, undefined);
  assert.match(result.text, /echo:hello headless/);
  const protocolInfo = await fetch(`${server.url}/api/info`, { headers: auth });
  assert.equal(protocolInfo.status, 200);
  const protocolInfoBody = await protocolInfo.json() as { version: string; pid: number; urls: string[]; paths: { tmp: string } };
  assert.equal(protocolInfoBody.version, VERSION);
  assert.equal(protocolInfoBody.pid, process.pid);
  assert.deepEqual(protocolInfoBody.urls, [server.url]);
  assert.ok(protocolInfoBody.paths.tmp.length > 0);

  const protocolLocation = await fetch(`${server.url}/api/location`, { headers: auth });
  assert.equal(protocolLocation.status, 200);
  const protocolLocationBody = await protocolLocation.json() as { directory: string; project: { id: string; directory: string; canonical: string } };
  assert.equal(protocolLocationBody.directory, project.directory);
  assert.match(protocolLocationBody.project.id, /^prj_/);
  assert.equal(protocolLocationBody.project.canonical, project.directory);

  const protocolCommands = await fetch(`${server.url}/api/command`, { headers: auth });
  assert.equal(protocolCommands.status, 200);
  const protocolCommandsBody = await protocolCommands.json() as { location: { directory: string }; data: Array<{ name: string; description?: string }> };
  assert.equal(protocolCommandsBody.location.directory, project.directory);
  assert.deepEqual(protocolCommandsBody.data.find((command) => command.name === "review"), {
    name: "review",
    description: "Review the current changes",
  });

  const foreignLocation = await fetch(`${server.url}/api/location?location%5Bdirectory%5D=%2Ftmp%2Fforeign`, { headers: auth });
  assert.equal(foreignLocation.status, 404);

  const protocolList = await fetch(`${server.url}/api/session`, { headers: auth });
  assert.equal(protocolList.status, 200);
  const protocolListBody = await protocolList.json() as { data: Array<{ id: string; projectID: string; location: { directory: string } }>; cursor: { previous: null; next: null } };
  assert.ok(protocolListBody.data.some((item) => item.id === result.sessionId));
  assert.equal(protocolListBody.data[0]?.location.directory, project.directory);
  assert.equal(protocolListBody.cursor.next, null);

  const protocolSession = await fetch(`${server.url}/api/session/${result.sessionId}`, { headers: auth });
  assert.equal(protocolSession.status, 200);
  const protocolSessionBody = await protocolSession.json() as { data: { id: string; model: { id: string; providerID: string }; tokens: { cache: { read: number; write: number } } } };
  assert.equal(protocolSessionBody.data.id, result.sessionId);
  assert.deepEqual(protocolSessionBody.data.model, { id: "mock-1", providerID: "mock" });
  assert.equal(typeof protocolSessionBody.data.tokens.cache.read, "number");

  const protocolMessages = await fetch(`${server.url}/api/session/${result.sessionId}/message`, { headers: auth });
  assert.equal(protocolMessages.status, 200);
  const protocolMessagesBody = await protocolMessages.json() as { data: Array<{ type: string; id: string }>; cursor: { previous: null; next: null } };
  assert.deepEqual(protocolMessagesBody.data.map((message) => message.type), ["user", "assistant"]);
  assert.equal(protocolMessagesBody.cursor.previous, null);

  const eventResponse = await fetch(`${server.url}/api/event?types=session.text.delta`, {
    headers: { ...auth, accept: "text/event-stream" },
  });
  assert.equal(eventResponse.status, 200);
  assert.match(eventResponse.headers.get("content-type") ?? "", /text\/event-stream/);
  const eventReader = eventResponse.body!.getReader();
  const decoder = new TextDecoder();
  const connected = await eventReader.read();
  assert.match(decoder.decode(connected.value), /"type":"server.connected"/);

  const protocolPrompt = await fetch(`${server.url}/api/session/${result.sessionId}/prompt`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ text: "second protocol prompt", files: [{ uri: "data:text/plain;base64,aGVsbG8", name: "attachment.txt" }], agents: [{ name: "explore" }], skills: [{ id: "review" }] }),
  });
  assert.equal(protocolPrompt.status, 200);
  const protocolPromptBody = await protocolPrompt.json() as { data: { id: string; sessionID: string; type: string; payload: { text: string; files?: Array<{ uri: string; name?: string }>; agents?: Array<{ name: string }>; skills?: Array<{ id: string }> }; delivery: string } };
  assert.equal(protocolPromptBody.data.sessionID, result.sessionId);
  assert.equal(protocolPromptBody.data.type, "user");
  assert.equal(protocolPromptBody.data.payload.text, "second protocol prompt");
  assert.equal(protocolPromptBody.data.payload.files?.[0]?.name, "attachment.txt");
  assert.equal(protocolPromptBody.data.payload.agents?.[0]?.name, "explore");
  assert.equal(protocolPromptBody.data.payload.skills?.[0]?.id, "review");
  assert.equal(protocolPromptBody.data.delivery, "steer");

  const queuedProtocolPrompt = await fetch(`${server.url}/api/session/${result.sessionId}/prompt`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ text: "queued protocol prompt", delivery: "queue" }),
  });
  assert.equal(queuedProtocolPrompt.status, 200);
  const queuedProtocolPromptBody = await queuedProtocolPrompt.json() as { data: { delivery: string; payload: { text: string } } };
  assert.equal(queuedProtocolPromptBody.data.delivery, "queue");
  assert.equal(queuedProtocolPromptBody.data.payload.text, "queued protocol prompt");

  let receivedProtocolText = false;
  for (let index = 0; index < 20 && !receivedProtocolText; index += 1) {
    const item = await eventReader.read();
    if (item.done) break;
    for (const line of decoder.decode(item.value).split("\\n")) {
      if (!line.startsWith("data: ")) continue;
      const event = JSON.parse(line.slice(6)) as { type: string; data?: { sessionID?: string } };
      if (event.type === "session.text.delta" && event.data?.sessionID === result.sessionId) receivedProtocolText = true;
    }
  }
  assert.equal(receivedProtocolText, true);
  await eventReader.cancel();

  const protocolWait = await fetch(`${server.url}/api/experimental/session/${result.sessionId}/wait`, {
    method: "POST",
    headers: auth,
  });
  assert.equal(protocolWait.status, 204);

  const protocolInbox = await fetch(`${server.url}/api/session/${result.sessionId}/inbox`, { headers: auth });
  assert.equal(protocolInbox.status, 200);
  const protocolInboxBody = await protocolInbox.json() as { data: Array<{ id: string }> };
  assert.deepEqual(protocolInboxBody.data, []);

  const protocolInterrupt = await fetch(`${server.url}/api/session/${result.sessionId}/interrupt`, {
    method: "POST",
    headers: auth,
  });
  assert.equal(protocolInterrupt.status, 200);
  const protocolInterruptBody = await protocolInterrupt.json() as { interrupted: boolean };
  assert.equal(typeof protocolInterruptBody.interrupted, "boolean");

  const completedProtocolMessages = await fetch(`${server.url}/api/session/${result.sessionId}/message`, { headers: auth });
  const completedProtocolMessagesBody = await completedProtocolMessages.json() as { data: Array<{ id: string; type: string; text?: string; files?: Array<{ name?: string }>; agents?: Array<{ name: string }>; skills?: Array<{ id: string }> }> };
  assert.deepEqual(completedProtocolMessagesBody.data.map((message) => message.type), [
    "user", "assistant", "user", "assistant", "user", "assistant",
  ]);
  assert.equal(completedProtocolMessagesBody.data[2]?.files?.[0]?.name, "attachment.txt");
  assert.equal((completedProtocolMessagesBody.data[2] as { text?: string }).text, "second protocol prompt");
  assert.equal(completedProtocolMessagesBody.data[2]?.agents?.[0]?.name, "explore");
  assert.equal(completedProtocolMessagesBody.data[2]?.skills?.[0]?.id, "review");
  const protocolMessage = await fetch(`${server.url}/api/session/${result.sessionId}/message/${completedProtocolMessagesBody.data[2]?.id}`, { headers: auth });
  const protocolMessageError = await protocolMessage.clone().text();
  assert.equal(protocolMessage.status, 200, protocolMessageError);
  const protocolMessageBody = await protocolMessage.json() as { data: { type: string; text: string } };
  assert.equal(protocolMessageBody.data.type, "user");
  assert.equal(protocolMessageBody.data.text, "second protocol prompt");

  const diffFile = join(project.directory, "diff-fixture.ts");
  writeFileSync(diffFile, "export const value = 1;\\n");
  const diffSnapshot = snapshots.create(result.sessionId, project.directory, completedProtocolMessagesBody.data[3]?.id);
  snapshots.backup(diffSnapshot, diffFile);
  writeFileSync(diffFile, "export const value = 2;\\n");
  snapshots.finalize(diffSnapshot);
  const sessionDiff = await fetch(`${server.url}/api/session/${result.sessionId}/diff?from=${completedProtocolMessagesBody.data[2]?.id}&context=0`, { headers: auth });
  const sessionDiffError = await sessionDiff.clone().text();
  assert.equal(sessionDiff.status, 200, sessionDiffError);
  const sessionDiffBody = await sessionDiff.json() as { data: Array<{ file: string; status: string; additions: number; deletions: number; patch: string }> };
  const diff = sessionDiffBody.data.find((item) => item.file === "diff-fixture.ts");
  assert.equal(diff?.status, "modified");
  assert.equal(diff?.additions, 1);
  assert.equal(diff?.deletions, 1);
  assert.match(diff?.patch ?? "", /-export const value = 1/);
  assert.match(diff?.patch ?? "", /\\+export const value = 2/);

  const activeSessions = await fetch(`${server.url}/api/session/active`, { headers: auth });
  assert.equal(activeSessions.status, 200);
  assert.ok((await activeSessions.json() as { data: Record<string, { type: string }> }).data);

  const switchAgent = await fetch(`${server.url}/api/session/${result.sessionId}/agent`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ agent: "plan" }),
  });
  assert.equal(switchAgent.status, 204);

  const switchModel = await fetch(`${server.url}/api/session/${result.sessionId}/model`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ model: { providerID: "mock", id: "mock-1" } }),
  });
  assert.equal(switchModel.status, 204);

  const forkedSession = await fetch(`${server.url}/api/session/${result.sessionId}/fork`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ before: null }),
  });
  assert.equal(forkedSession.status, 200);
  const forkedSessionBody = await forkedSession.json() as { data: { id: string; parentID: string } };
  assert.equal(forkedSessionBody.data.parentID, result.sessionId);

  const forkedMessages = await fetch(`${server.url}/api/session/${forkedSessionBody.data.id}/message`, { headers: auth });
  const forkedMessagesBody = await forkedMessages.json() as { data: Array<{ type: string }> };
  assert.equal(forkedMessagesBody.data.length, 6);

  const removeFork = await fetch(`${server.url}/api/session/${forkedSessionBody.data.id}`, { method: "DELETE", headers: auth });
  assert.equal(removeFork.status, 204);

  const createdProtocolSession = await fetch(`${server.url}/api/session`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ title: "OpenCode protocol session", agent: "build" }),
  });
  assert.equal(createdProtocolSession.status, 200);
  const createdProtocolSessionBody = await createdProtocolSession.json() as { data: { id: string; title: string } };
  assert.match(createdProtocolSessionBody.data.id, /^ses/);
  assert.equal(createdProtocolSessionBody.data.title, "OpenCode protocol session");

  const inboxOnlyPrompt = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/prompt`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ text: "store this for later", resume: false }),
  });
  assert.equal(inboxOnlyPrompt.status, 200);
  const inboxOnlyBody = await inboxOnlyPrompt.json() as { data: { id: string; delivery: string } };
  assert.equal(inboxOnlyBody.data.delivery, "steer");

  const pendingInbox = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/inbox`, { headers: auth });
  const pendingInboxBody = await pendingInbox.json() as { data: Array<{ id: string; payload: { text: string }; delivery: string }> };
  assert.equal(pendingInboxBody.data.length, 1);
  assert.equal(pendingInboxBody.data[0]?.payload.text, "store this for later");

  const changeInboxDelivery = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/inbox/${inboxOnlyBody.data.id}`, {
    method: "PATCH",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ delivery: "queue" }),
  });
  const changeInboxBody = await changeInboxDelivery.text();
  assert.equal(changeInboxDelivery.status, 204, changeInboxBody);

  const queuedInbox = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/inbox`, { headers: auth });
  const queuedInboxBody = await queuedInbox.json() as { data: Array<{ delivery: string }> };
  assert.equal(queuedInboxBody.data[0]?.delivery, "queue");

  const cancelInbox = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/inbox/${inboxOnlyBody.data.id}`, {
    method: "DELETE",
    headers: auth,
  });
  assert.equal(cancelInbox.status, 204);
  assert.equal(store.listMessages(createdProtocolSessionBody.data.id).length, 0);

  const protocolCommand = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/command`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ name: "review", text: "current diff" }),
  });
  assert.equal(protocolCommand.status, 204);

  const commandWait = await fetch(`${server.url}/api/experimental/session/${createdProtocolSessionBody.data.id}/wait`, {
    method: "POST",
    headers: auth,
  });
  assert.equal(commandWait.status, 204);

  const syntheticPrompt = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/synthetic`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ text: "A build notification arrived", description: "Build status", metadata: { source: "test" } }),
  });
  assert.equal(syntheticPrompt.status, 200);
  const syntheticPromptBody = await syntheticPrompt.json() as { data: { id: string; type: string; payload: { text: string } } };
  assert.equal(syntheticPromptBody.data.type, "synthetic");
  assert.equal(syntheticPromptBody.data.payload.text, "A build notification arrived");

  const syntheticWait = await fetch(`${server.url}/api/experimental/session/${createdProtocolSessionBody.data.id}/wait`, {
    method: "POST",
    headers: auth,
  });
  assert.equal(syntheticWait.status, 204);

  const protocolContext = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/context`, { headers: auth });
  assert.equal(protocolContext.status, 200);
  const protocolContextBody = await protocolContext.json() as { data: Array<{ type: string; text?: string; description?: string; metadata?: { source?: string } }> };
  assert.equal(protocolContextBody.data.length, 4);
  assert.equal(protocolContextBody.data[2]?.type, "synthetic");
  assert.equal(protocolContextBody.data[2]?.text, "A build notification arrived");
  assert.equal(protocolContextBody.data[2]?.description, "Build status");
  assert.equal(protocolContextBody.data[2]?.metadata?.source, "test");

  const permissionCreate = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/permission`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ action: "bash", resources: ["echo permission-test"], save: ["echo permission-test"], message: "Run shell command" }),
  });
  assert.equal(permissionCreate.status, 200);
  const permissionCreateBody = await permissionCreate.json() as { data: { id: string; effect: string } };
  assert.equal(permissionCreateBody.data.effect, "ask");

  const permissionList = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/permission`, { headers: auth });
  const permissionListBody = await permissionList.json() as { data: Array<{ id: string; action: string; resources: string[] }> };
  assert.equal(permissionListBody.data.length, 1);
  assert.equal(permissionListBody.data[0]?.id, permissionCreateBody.data.id);
  assert.equal(permissionListBody.data[0]?.action, "bash");

  const permissionGet = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/permission/${permissionCreateBody.data.id}`, { headers: auth });
  assert.equal(permissionGet.status, 200);

  const permissionReply = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/permission/${permissionCreateBody.data.id}/reply`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ decision: "once" }),
  });
  assert.equal(permissionReply.status, 204);

  const clearedPermissions = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}/permission`, { headers: auth });
  assert.deepEqual((await clearedPermissions.json() as { data: unknown[] }).data, []);

  const deletedProtocolSession = await fetch(`${server.url}/api/session/${createdProtocolSessionBody.data.id}`, {
    method: "DELETE",
    headers: auth,
  });
  assert.equal(deletedProtocolSession.status, 204);


  const sessions = await fetch(`${server.url}/sessions`, { headers: auth });
  const sessionsBody = (await sessions.json()) as { sessions: Array<{ id: string }> };
  assert.equal(sessionsBody.sessions.length, 1);
  assert.equal(sessionsBody.sessions[0]?.id, result.sessionId);

  const session = await fetch(`${server.url}/sessions/${result.sessionId}`, { headers: auth });
  const sessionBody = (await session.json()) as { session: { title: string }; messages: Array<{ role: string }> };
  assert.equal(sessionBody.session.title, "hello headless");
  assert.deepEqual(sessionBody.messages.map((message) => message.role), ["user", "assistant", "user", "assistant", "user", "assistant"]);

  const markdown = await fetch(`${server.url}/sessions/${result.sessionId}/export`, { headers: auth });
  assert.equal(markdown.status, 200);
  assert.match(await markdown.text(), /hello headless/);

  const missing = await fetch(`${server.url}/sessions/nope`, { headers: auth });
  assert.equal(missing.status, 404);

  const foreignSession = store.createSession({ directory: "/tmp/codeagent-foreign-project", title: "private session" });
  const foreignRead = await fetch(`${server.url}/sessions/${foreignSession.id}`, { headers: auth });
  assert.equal(foreignRead.status, 404);
  assert.doesNotMatch(await foreignRead.text(), /private session/);

  const foreignRun = await fetch(`${server.url}/run`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ prompt: "continue", sessionId: foreignSession.id, stream: false }),
  });
  assert.equal(foreignRun.status, 404);
});

test("serve: streams SSE events for a run", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const provider = await startMockProvider((_request, res) => {
    openSse(res);
    res.write(textChunk("streamed answer"));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());
  const store = new SessionStore(":memory:");
  const server = await startServer({
    directory: project.directory,
    port: 0,
    config: ConfigSchema.parse(mockConfig(provider.baseURL)),
    store,
    autoApprove: true,
  });
  t.after(async () => {
    await server.close();
    store.close();
  });

  const response = await fetch(`${server.url}/run`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ prompt: "stream please" }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const text = await response.text();
  assert.match(text, /"type":"text"/);
  assert.match(text, /streamed answer/);
  assert.match(text, /"type":"done"/);
});

test("serve: binds a dedicated port and reports it", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  const server = await startServer({
    directory: project.directory,
    port: 0,
    config: ConfigSchema.parse(mockConfig("http://127.0.0.1:1")),
    store,
  });
  t.after(async () => {
    await server.close();
    store.close();
  });
  assert.ok(server.port > 0);
  assert.equal(server.url, `http://127.0.0.1:${server.port}`);
});

test("serve: refuses unauthenticated non-loopback binds", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());

  await assert.rejects(
    () =>
      startServer({
        directory: project.directory,
        host: "0.0.0.0",
        port: 0,
        config: ConfigSchema.parse({}),
      }),
    /without authentication/,
  );
});

test("serve: aborts provider work when an SSE client disconnects", async (t) => {
  const project = tempProject();
  t.after(() => project.cleanup());

  let markStarted: () => void = () => undefined;
  let markClosed: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const upstreamClosed = new Promise<void>((resolve) => {
    markClosed = resolve;
  });
  const provider = await startMockProvider((_request, res) => {
    openSse(res);
    markStarted();
    res.once("close", markClosed);
  });
  t.after(() => provider.close());

  const store = new SessionStore(":memory:");
  const server = await startServer({
    directory: project.directory,
    port: 0,
    config: ConfigSchema.parse(mockConfig(provider.baseURL)),
    store,
    autoApprove: true,
  });
  t.after(async () => {
    await server.close();
    store.close();
  });

  const response = await fetch(`${server.url}/run`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ prompt: "cancel this run" }),
  });
  assert.equal(response.status, 200);
  assert.ok(response.body);

  const startedResult = await Promise.race([
    started.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
  ]);
  assert.equal(startedResult, true, "agent reached the upstream model before the client disconnects");

  await response.body.cancel();
  const closedResult = await Promise.race([
    upstreamClosed.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
  ]);
  assert.equal(closedResult, true, "upstream provider stream was closed after client disconnect");
});
