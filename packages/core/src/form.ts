/**
 * Adapted from OpenCode packages/core/src/form.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849.
 * Implements scoped interactive forms, deferred replies, cancellation and schema validation.
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Cache, Context, Deferred, Duration, Effect, Exit, Layer, Option, Schema } from "effect";
import * as FormSchema from "../../schema/src/form.js";
import * as Bus from "./bus.js";

const RETENTION = Duration.minutes(10);

export const ID = FormSchema.ID;
export type ID = FormSchema.ID;
export const Info = FormSchema.Info;
export type Info = FormSchema.Info;
export const Field = FormSchema.Field;
export type Field = FormSchema.Field;
export const Fields = FormSchema.Fields;
export type Fields = FormSchema.Fields;
export const When = FormSchema.When;
export type When = FormSchema.When;
export const State = FormSchema.State;
export type State = FormSchema.State;
export type TerminalState = Exclude<State, { readonly status: "pending" }>;
export const Answer = FormSchema.Answer;
export type Answer = FormSchema.Answer;
export const Reply = FormSchema.Reply;
export type Reply = FormSchema.Reply;
export const Event = FormSchema.Event;

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("Form.NotFoundError", {
  id: ID,
}) {
  override get message() {
    return `Form not found: ${this.id}`;
  }
}

export class AlreadySettledError extends Schema.TaggedError<AlreadySettledError>()("Form.AlreadySettledError", {
  id: ID,
}) {
  override get message() {
    return `Form already settled: ${this.id}`;
  }
}

export class AlreadyExistsError extends Schema.TaggedError<AlreadyExistsError>()("Form.AlreadyExistsError", {
  id: ID,
}) {
  override get message() {
    return `Form already exists: ${this.id}`;
  }
}

export class InvalidAnswerError extends Schema.TaggedError<InvalidAnswerError>()("Form.InvalidAnswerError", {
  id: ID,
  message: Schema.String,
}) {}

export class InvalidFormError extends Schema.TaggedError<InvalidFormError>()("Form.InvalidFormError", {
  message: Schema.String,
}) {}

export type CreateInput = Omit<Info, "id"> & { readonly id?: ID };

export interface ReplyInput {
  readonly id: ID;
  readonly answer: Answer;
}

export interface CancelOptions {
  readonly message?: string;
}

export interface ListInput {
  readonly sessionID?: Info["sessionID"];
}

export interface Interface {
  readonly close: Effect.Effect<void>;
  readonly create: (input: CreateInput) => Effect.Effect<Info, AlreadyExistsError | InvalidFormError>;
  readonly ask: (input: CreateInput) => Effect.Effect<TerminalState, AlreadyExistsError | InvalidFormError>;
  readonly get: (id: ID) => Effect.Effect<Info, NotFoundError>;
  readonly list: (input?: ListInput) => Effect.Effect<ReadonlyArray<Info>>;
  readonly state: (id: ID) => Effect.Effect<State, NotFoundError>;
  readonly reply: (input: ReplyInput) => Effect.Effect<void, AlreadySettledError | InvalidAnswerError | NotFoundError>;
  readonly cancel: (id: ID, options?: CancelOptions) => Effect.Effect<void, AlreadySettledError | NotFoundError>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/Form") {}

interface Entry {
  readonly form: Info;
  readonly state: State;
  readonly deferred: Deferred.Deferred<TerminalState>;
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service;
    let closed = false;
    const forms = yield* Cache.makeWith<ID, Entry>(
      () => Effect.die(new Error("Form cache must be used via set/getSuccess, never get")),
      {
        capacity: Number.MAX_SAFE_INTEGER,
        timeToLive: (exit) =>
          Exit.isSuccess(exit) && exit.value.state.status === "pending" ? Duration.infinity : RETENTION,
      },
    );

    const requireEntry = Effect.fn("Form.requireEntry")((id: ID) =>
      Cache.getSuccess(forms, id).pipe(
        Effect.flatMap((entry) => Effect.fromOption(entry, () => new NotFoundError({ id }))),
      ),
    );

    const create = Effect.fn("Form.create")((input: CreateInput) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const id = input.id ?? ID.create();
          const existing = yield* Cache.getSuccess(forms, id);
          if (Option.isSome(existing)) return yield* new AlreadyExistsError({ id });
          const invalid = validateFields(input.fields);
          if (invalid) return yield* new InvalidFormError({ message: invalid });
          const form: Info = {
            id,
            sessionID: input.sessionID,
            title: input.title,
            ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
            fields: input.fields,
          };
          const entry: Entry = {
            form,
            state: { status: "pending" },
            deferred: yield* Deferred.make<TerminalState>(),
          };
          yield* Cache.set(forms, id, entry);
          yield* bus.publish(Event.Created, { form }).pipe(Effect.onError(() => Cache.invalidate(forms, id)));
          if (closed) yield* cancel(id).pipe(Effect.orDie);
          return form;
        }),
      ),
    );

    const ask = Effect.fn("Form.ask")((input: CreateInput) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const form = yield* create(input);
          const entry = yield* requireEntry(form.id).pipe(Effect.orDie);
          return yield* restore(Deferred.await(entry.deferred)).pipe(
            Effect.onInterrupt(() => Effect.ignore(cancel(form.id))),
          );
        }),
      ),
    );

    const get = Effect.fn("Form.get")(function* (id: ID) {
      return (yield* requireEntry(id)).form;
    });

    const list = Effect.fn("Form.list")(function* (input?: ListInput) {
      const entries = yield* Cache.values(forms);
      return Array.from(entries)
        .filter((entry) => entry.state.status === "pending")
        .filter((entry) => input?.sessionID === undefined || entry.form.sessionID === input.sessionID)
        .map((entry) => entry.form);
    });

    const state = Effect.fn("Form.state")(function* (id: ID) {
      return (yield* requireEntry(id)).state;
    });

    const reply = Effect.fn("Form.reply")((input: ReplyInput) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const entry = yield* requireEntry(input.id);
          if (entry.state.status !== "pending") return yield* new AlreadySettledError({ id: input.id });
          const invalid = validateAnswer(entry.form.fields, input.answer);
          if (invalid) return yield* new InvalidAnswerError({ id: input.id, message: invalid });
          const next: TerminalState = { status: "answered", answer: input.answer };
          yield* bus.publish(Event.Replied, {
            id: input.id,
            sessionID: entry.form.sessionID,
            answer: input.answer,
          });
          yield* Cache.set(forms, input.id, { ...entry, state: next });
          yield* Deferred.succeed(entry.deferred, next);
        }),
      ),
    );

    const cancel = Effect.fn("Form.cancel")((id: ID, options?: CancelOptions) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const entry = yield* requireEntry(id);
          if (entry.state.status !== "pending") return yield* new AlreadySettledError({ id });
          const next: TerminalState = {
            status: "cancelled",
            ...(options?.message === undefined ? {} : { message: options.message }),
          };
          yield* bus.publish(Event.Cancelled, { id, sessionID: entry.form.sessionID });
          yield* Cache.set(forms, id, { ...entry, state: next });
          yield* Deferred.succeed(entry.deferred, next);
        }),
      ),
    );

    const close = Effect.sync(() => {
      closed = true;
    }).pipe(
      Effect.andThen(Cache.values(forms)),
      Effect.flatMap((entries) =>
        Effect.forEach(
          Array.from(entries).filter((entry) => entry.state.status === "pending"),
          (entry) => cancel(entry.form.id).pipe(Effect.ignore),
          { discard: true },
        ),
      ),
    );
    yield* Effect.addFinalizer(() => close);

    return Service.of({ create, ask, get, list, state, reply, cancel, close });
  }),
);

export const live = Layer.provide(layer, Bus.layer());

export function validateAnswer(fields: ReadonlyArray<Field>, answer: Answer): string | undefined {
  const definitions = new Map(fields.map((field) => [field.key, field] as const));
  for (const key of Object.keys(answer)) {
    if (!definitions.has(key)) return `Unknown form field: ${key}`;
  }
  for (const field of fields) {
    const value = answer[field.key];
    if (field.type === "external") {
      if (value !== true) return `External form field must be acknowledged: ${field.key}`;
      continue;
    }
    const active = isActive(field, answer);
    if (value === undefined) {
      if (field.required && active) return `Missing required form field: ${field.key}`;
      continue;
    }
    if (!active) return `Form field is not active: ${field.key}`;
    const invalid = validateField(field, value);
    if (invalid) return invalid;
  }
}

type InputField = Exclude<Field, FormSchema.ExternalField>;

function isActive(field: InputField, answer: Answer) {
  if (!field.when) return true;
  return field.when.every((when) => matches(when, answer[when.key]));
}

function matches(when: When, value: FormSchema.Value | undefined) {
  if (value === undefined) return false;
  const hit = Array.isArray(value) ? value.some((item) => item === when.value) : value === when.value;
  return when.op === "eq" ? hit : !hit;
}

export function validateFields(fields: ReadonlyArray<Field>): string | undefined {
  if (fields.length === 0) return "Form must have at least one field";
  const earlier = new Map<string, InputField>();
  const keys = new Set<string>();
  for (const field of fields) {
    if (keys.has(field.key)) return `Duplicate form field key: ${field.key}`;
    keys.add(field.key);
    if (field.type === "external") continue;
    for (const when of field.when ?? []) {
      const target = earlier.get(when.key);
      if (!target) return `Form field condition must reference an earlier field: ${field.key} -> ${when.key}`;
      const invalid = validateWhen(when, target);
      if (invalid) return `${invalid}: ${field.key} -> ${when.key}`;
    }
    earlier.set(field.key, field);
  }
}

function validateWhen(when: When, target: InputField) {
  if (target.type === "boolean") {
    if (typeof when.value !== "boolean") return "Form field condition value must be a boolean";
    return;
  }
  if (target.type === "number" || target.type === "integer") {
    if (typeof when.value !== "number") return "Form field condition value must be a number";
    return;
  }
  if (typeof when.value !== "string") return "Form field condition value must be a string";
  const options = target.type === "multiselect" ? target.options : target.type === "string" ? target.options : undefined;
  const closed = target.type === "multiselect" ? !target.custom : target.type === "string" && options !== undefined && !target.custom;
  if (closed && !options?.some((option) => option.value === when.value)) {
    return "Form field condition value must be one of the field's options";
  }
}

function validateField(field: InputField, value: FormSchema.Value): string | undefined {
  if (field.type === "string") {
    if (typeof value !== "string") return `Expected string for form field: ${field.key}`;
    if (field.required && value.length === 0) return `Missing required form field: ${field.key}`;
    if (field.minLength !== undefined && value.length < field.minLength) return `Form field is too short: ${field.key}`;
    if (field.maxLength !== undefined && value.length > field.maxLength) return `Form field is too long: ${field.key}`;
    if (field.pattern !== undefined) {
      try {
        if (!new RegExp(field.pattern).test(value)) return `Form field does not match pattern: ${field.key}`;
      } catch {
        return `Form field has invalid pattern: ${field.key}`;
      }
    }
    if (field.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
      return `Expected email for form field: ${field.key}`;
    if (field.format === "uri" && !URL.canParse(value)) return `Expected URI for form field: ${field.key}`;
    if (field.format === "date" && !isDate(value)) return `Expected date for form field: ${field.key}`;
    if (field.format === "date-time" && !isDateTime(value)) return `Expected date-time for form field: ${field.key}`;
    if (field.options && !field.custom && !field.options.some((option) => option.value === value)) {
      return `Invalid option for form field: ${field.key}`;
    }
    return;
  }
  if (field.type === "number" || field.type === "integer") {
    if (typeof value !== "number" || !Number.isFinite(value)) return `Expected number for form field: ${field.key}`;
    if (field.type === "integer" && !Number.isInteger(value)) return `Expected integer for form field: ${field.key}`;
    if (field.minimum !== undefined && value < field.minimum) return `Form field is too small: ${field.key}`;
    if (field.maximum !== undefined && value > field.maximum) return `Form field is too large: ${field.key}`;
    return;
  }
  if (field.type === "boolean") {
    if (typeof value !== "boolean") return `Expected boolean for form field: ${field.key}`;
    return;
  }
  if (field.type === "multiselect") {
    if (!isStringArray(value)) return `Expected string array for form field: ${field.key}`;
    if (field.required && value.length === 0) return `Missing required form field: ${field.key}`;
    if (field.minItems !== undefined && value.length < field.minItems)
      return `Too few selections for form field: ${field.key}`;
    if (field.maxItems !== undefined && value.length > field.maxItems)
      return `Too many selections for form field: ${field.key}`;
    if (!field.custom && value.some((item) => !field.options.some((option) => option.value === item))) {
      return `Invalid option for form field: ${field.key}`;
    }
  }
}

function isStringArray(value: FormSchema.Value): value is ReadonlyArray<string> {
  return Array.isArray(value) && value.every((item): item is string => typeof item === "string");
}

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isDateTime(value: string) {
  return !Number.isNaN(new Date(value).getTime());
}

export * as Form from "./form.js";
