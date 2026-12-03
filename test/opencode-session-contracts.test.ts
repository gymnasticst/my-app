import assert from "node:assert/strict";
import test from "node:test";
import * as SessionErrors from "../packages/core/src/session/error.js";
import * as SessionSchema from "../packages/core/src/session/schema.js";
import * as SessionMessage from "../packages/core/src/session/message.js";

test("session schema exposes the upstream session and message identifiers", () => {
  assert.match(SessionSchema.ID.create(), /^ses_/);
  assert.match(SessionMessage.ID.create(), /^msg_/);
});

test("session errors preserve typed identity and actionable messages", () => {
  const sessionID = SessionSchema.ID.create();
  const messageID = SessionMessage.ID.create();

  const missing = new SessionErrors.NotFoundError({ sessionID });
  assert.equal(missing._tag, "Session.NotFoundError");
  assert.equal(missing.sessionID, sessionID);

  const invalidCursor = new SessionErrors.InvalidListCursorError();
  assert.equal(invalidCursor.message, "Invalid cursor");

  const decode = new SessionErrors.MessageDecodeError({ sessionID, messageID });
  assert.equal(decode.message, `Failed to decode message ${messageID} in session ${sessionID}`);

  const closed = new SessionErrors.ClosedError({ sessionID });
  assert.equal(closed.message, `Session is closed and read-only: ${sessionID}`);
});
