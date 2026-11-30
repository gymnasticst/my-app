import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { AgentRuntime } from "../src/core/agent/runtime.js";
import { ConfigSchema } from "../src/core/config/schema.js";
import { SessionStore } from "../src/core/session/db.js";
import { SnapshotStore } from "../src/core/session/snapshots.js";
import { finishChunk, mockConfig, openSse, sseDone, startMockProvider, tempProject, textChunk } from "./helpers.js";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), Buffer.alloc(48, 7)]);

test("images: sends vision content and picks up @image mentions", async (t) => {
  const project = tempProject({ "package.json": '{"name":"fixture"}\n' });
  writeFileSync(join(project.directory, "shot.png"), PNG);
  t.after(() => project.cleanup());
  const provider = await startMockProvider((_request, res) => {
    openSse(res);
    res.write(textChunk("I can see the image."));
    res.write(finishChunk());
    res.write(sseDone());
    res.end();
  });
  t.after(() => provider.close());
  const store = new SessionStore(":memory:");
  const config = ConfigSchema.parse(mockConfig(provider.baseURL));
  const runtime = await AgentRuntime.create({
    config,
    directory: project.directory,
    store,
    snapshots: new SnapshotStore(store, join(project.home, "snapshots")),
    autoApprove: true,
  });
  t.after(() => runtime.close());

  const result = await runtime.run({ prompt: "What is in this screenshot?", images: ["shot.png"] });
  assert.equal(result.error, undefined);
  assert.match(result.text, /I can see the image/);

  const first = provider.requests[0]?.body as { messages?: Array<{ role: string; content: unknown }> };
  const user = first.messages?.filter((message) => message.role === "user").pop();
  assert.ok(user);
  assert.ok(Array.isArray(user.content));
  const image = (user.content as Array<any>).find((part) => part.type === "image_url");
  assert.ok(image);
  assert.match(image.image_url.url, /^data:image\/png;base64,/);
  const text = (user.content as Array<any>).find((part) => part.type === "text");
  assert.match(text.text, /What is in this screenshot/);

  const mentioned = await runtime.run({ prompt: "@shot.png describe the layout" });
  assert.equal(mentioned.error, undefined);
  const second = provider.requests[1]?.body as { messages?: Array<{ role: string; content: unknown }> };
  const mentionedUser = second.messages?.filter((message) => message.role === "user").pop();
  assert.ok(mentionedUser);
  assert.ok(Array.isArray(mentionedUser.content));
  assert.ok((mentionedUser.content as Array<any>).some((part) => part.type === "image_url"));
});

test("images: rejects a model without vision support", async (t) => {
  const project = tempProject();
  writeFileSync(join(project.directory, "shot.png"), PNG);
  t.after(() => project.cleanup());
  const store = new SessionStore(":memory:");
  const config = ConfigSchema.parse(mockConfig("http://127.0.0.1:1"));
  config.provider.mock.models!["mock-1"] = {
    ...config.provider.mock.models!["mock-1"],
    attachment: false,
  };
  const runtime = await AgentRuntime.create({
    config,
    directory: project.directory,
    store,
    snapshots: new SnapshotStore(store, join(project.home, "snapshots")),
    autoApprove: true,
  });
  t.after(() => runtime.close());
  await assert.rejects(
    runtime.run({ prompt: "look", images: ["shot.png"] }),
    /does not accept image attachments/,
  );
});
