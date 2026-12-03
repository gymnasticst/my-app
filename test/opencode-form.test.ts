import assert from "node:assert/strict";
import test from "node:test";
import { Cause, Effect, Fiber } from "effect";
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

test("form ask resolves from a reply and cancellation resolves with a terminal state", async () => {
  const result = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const forms = yield* Form.Service;
    const ask = yield* Effect.fork(forms.ask({
      sessionID: "session_test",
      title: "Enter a key",
      fields: [{ key: "key", type: "string", required: true }],
    }));
    const pending = yield* forms.list();
    const first = pending[0]!;
    yield* forms.reply({ id: first.id, answer: { key: "secret" } });
    const answered = yield* Fiber.join(ask);

    const cancelAsk = yield* Effect.fork(forms.ask({
      sessionID: "session_test",
      title: "Authorize",
      fields: [{ key: "ack", type: "boolean", required: true }],
    }));
    const second = (yield* forms.list()).find((item) => item.title === "Authorize")!;
    yield* forms.cancel(second.id, { message: "Cancelled by test" });
    const cancelled = yield* Fiber.join(cancelAsk);
    return { answered, cancelled };
  })).pipe(Effect.provide(Form.live)));

  assert.deepEqual(result.answered, { status: "answered", answer: { key: "secret" } });
  assert.deepEqual(result.cancelled, { status: "cancelled", message: "Cancelled by test" });
});
