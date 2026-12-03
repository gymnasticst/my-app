import assert from "node:assert/strict";
import test from "node:test";
import { SessionMessage } from "../packages/schema/src/session-message.js";
import { splitConversation } from "../packages/core/src/session/compaction-transcript.js";

const user = (id: string, text: string) => ({
  id: SessionMessage.ID.make(id),
  type: "user",
  text,
  files: [],
  agents: [],
  skills: [],
  time: { created: 1 },
}) as unknown as SessionMessage.Info;

const assistant = (id: string, text: string) => ({
  id: SessionMessage.ID.make(id),
  type: "assistant",
  agent: "build",
  model: { providerID: "openai", id: "gpt-5" },
  content: [{ type: "text", text }],
  time: { created: 1 },
}) as unknown as SessionMessage.Info;

const completed = (recent: string) => ({
  id: SessionMessage.ID.make("msg_previous_checkpoint"),
  type: "compaction",
  status: "completed",
  reason: "auto",
  summary: "Earlier work",
  metadata: { recent },
  time: { created: 1 },
}) as unknown as SessionMessage.Info;

test("split keeps the newest whole exchange within the retained-tail budget", () => {
  const messages = [
    user("msg_old_user", "old"),
    assistant("msg_old_assistant", "old reply"),
    user("msg_recent_user", "current"),
    assistant("msg_recent_assistant", "done"),
  ];
  assert.equal(splitConversation(messages, 15)?.keepID, messages[2]!.id);
});

test("split keeps only the latest exchange when the entire conversation fits", () => {
  const messages = [
    user("msg_first_user", "first"),
    assistant("msg_first_assistant", "first reply"),
    user("msg_last_user", "last"),
    assistant("msg_last_assistant", "last reply"),
  ];
  assert.equal(splitConversation(messages, 10_000)?.keepID, messages[2]!.id);
});

test("split summarizes a single exchange when no previous summary exists", () => {
  const messages = [user("msg_single_user", "one request"), assistant("msg_single_assistant", "one answer")];
  assert.equal(splitConversation(messages, 10_000)?.keepID, undefined);
});

test("split can retain the full current tail after an earlier checkpoint", () => {
  const messages = [
    completed("verbatim recent context"),
    user("msg_after_checkpoint_user", "continue"),
    assistant("msg_after_checkpoint_assistant", "continued"),
  ];
  assert.equal(splitConversation(messages, 10_000)?.keepID, messages[1]!.id);
});

test("split returns undefined when history contains no summary-worthy transcript text", () => {
  assert.equal(splitConversation([completed("")], 10_000), undefined);
});
