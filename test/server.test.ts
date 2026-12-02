import assert from "node:assert/strict";
import test from "node:test";
import { startServer, type RunningServer } from "../src/server/api.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { SessionStore } from "../src/core/session/db.js";
import { VERSION } from "../src/brand.js";
import { finishChunk, mockConfig, openSse, sseDone, startMockProvider, tempProject, textChunk } from "./helpers.js";

test("serve: headless API authenticates, runs a prompt and lists sessions", async (t) => {
  const project = tempProject({ "package.json": '{"name":"fixture"}\n' });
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

  const run = await fetch(`${server.url}/run`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ prompt: "hello headless", stream: false }),
  });
  assert.equal(run.status, 200);
  const result = (await run.json()) as { sessionId: string; text: string; error?: string };
  assert.equal(result.error, undefined);
  assert.match(result.text, /echo:hello headless/);

  const sessions = await fetch(`${server.url}/sessions`, { headers: auth });
  const sessionsBody = (await sessions.json()) as { sessions: Array<{ id: string }> };
  assert.equal(sessionsBody.sessions.length, 1);
  assert.equal(sessionsBody.sessions[0]?.id, result.sessionId);

  const session = await fetch(`${server.url}/sessions/${result.sessionId}`, { headers: auth });
  const sessionBody = (await session.json()) as { session: { title: string }; messages: Array<{ role: string }> };
  assert.equal(sessionBody.session.title, "hello headless");
  assert.deepEqual(sessionBody.messages.map((message) => message.role), ["user", "assistant"]);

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
