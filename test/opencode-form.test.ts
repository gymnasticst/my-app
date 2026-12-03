import assert from "node:assert/strict";
import test from "node:test";
import { Cause, Effect } from "effect";
import * as Form from "../packages/core/src/form.js";

test("form validation checks required values, conditional fields and closed options", () => {
  const fields: Form.Fields = [
    {
      key: "auth",
      type: "string",
      required: true,
      options: [{ value: "key", label: "API key" }, { value: "oauth", label: "OAuth" }],
    },
    {
      key: "token",
      type: "string",
      required: true,
      when: [{ key: "auth", op: "eq", value: "key" }],
      minLength: 4,
    },
  ];

  assert.equal(Form.validateFields(fields), undefined);
  assert.match(Form.validateAnswer(fields, {} as Form.Answer) ?? "", /Missing required form field: auth/);
  assert.match(Form.validateAnswer(fields, { auth: "unknown" }) ?? "", /Invalid option for form field: auth/);
  assert.match(Form.validateAnswer(fields, { auth: "key", token: "x" }) ?? "", /too short/);
  assert.match(Form.validateAnswer(fields, { auth: "oauth", token: "secret" }) ?? "", /not active/);
  assert.equal(Form.validateAnswer(fields, { auth: "key", token: "secret" }), undefined);
});

test("form validation rejects duplicate keys and forward conditional references", () => {
  assert.match(Form.validateFields([
    { key: "value", type: "string" },
    { key: "value", type: "string" },
  ]) ?? "", /Duplicate form field key/);

  assert.match(Form.validateFields([
    { key: "dependent", type: "string", when: [{ key: "later", op: "eq", value: "yes" }] },
    { key: "later", type: "string" },
  ]) ?? "", /must reference an earlier field/);
});

test("form service creates, validates, replies and retains terminal state", async () => {
  const result = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const forms = yield* Form.Service;
    const form = yield* forms.create({
      sessionID: "session_test",
      title: "Provider authentication",
      fields: [{ key: "apiKey", type: "string", required: true, minLength: 5 }],
    });
    const invalid = yield* Effect.exit(forms.reply({ id: form.id, answer: {} }));
    yield* forms.reply({ id: form.id, answer: { apiKey: "valid-secret" } });
    const state = yield* forms.state(form.id);
    const pending = yield* forms.list();
    return { form, invalid, state, pending };
  })).pipe(Effect.provide(Form.live)));

  assert.equal(result.form.title, "Provider authentication");
  assert.equal(result.invalid._tag, "Failure");
  if (result.invalid._tag === "Failure") {
    assert.ok(Cause.squash(result.invalid.cause) instanceof Form.InvalidAnswerError);
  }
  assert.deepEqual(result.state, { status: "answered", answer: { apiKey: "valid-secret" } });
  assert.equal(result.pending.length, 0);
});

test("form cancellation settles a pending form and retains the terminal state", async () => {
  const result = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const forms = yield* Form.Service;
    const form = yield* forms.create({
      sessionID: "session_test",
      title: "Authorize",
      fields: [{ key: "ack", type: "boolean", required: true }],
    });
    yield* forms.cancel(form.id, { message: "Cancelled by test" });
    return yield* forms.state(form.id);
  })).pipe(Effect.provide(Form.live)));

  assert.deepEqual(result, { status: "cancelled", message: "Cancelled by test" });
});
