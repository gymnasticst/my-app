import assert from "node:assert/strict";
import test from "node:test";
import { Permission } from "../packages/schema/src/permission.js";
import * as Wildcard from "../packages/core/src/util/wildcard.js";
import * as PermissionPolicy from "../packages/core/src/permission/policy.js";

const rule = (action: string, resource: string, effect: Permission.Effect): Permission.Rule => ({
  action,
  resource,
  effect,
});

test("wildcard matching normalizes separators and supports star, question and optional trailing resources", () => {
  assert.equal(Wildcard.match("src\\file.ts", "src/file.ts", false), true);
  assert.equal(Wildcard.match("src/file.ts", "src/*.ts", false), true);
  assert.equal(Wildcard.match("src/file.ts", "src/file.?s", false), true);
  assert.equal(Wildcard.match("src/file.ts", "src/file.ts *", false), true);
  assert.equal(Wildcard.match("src/file.ts detail", "src/file.ts *", false), true);
  assert.equal(Wildcard.match("src/file.ts", "src/*.js", false), false);
});

test("permission defaults to ask and applies last matching rule wins", () => {
  assert.equal(PermissionPolicy.evaluate(PermissionPolicy.empty, "read", "src/a.ts").effect, "ask");
  const policy = PermissionPolicy.fromRules([
    rule("read", "*", "allow"),
    rule("read", "secrets/*", "deny"),
    rule("read", "secrets/public.txt", "allow"),
  ]);
  assert.equal(PermissionPolicy.evaluate(policy, "read", "src/a.ts").effect, "allow");
  assert.equal(PermissionPolicy.evaluate(policy, "read", "secrets/key.txt").effect, "deny");
  assert.equal(PermissionPolicy.evaluate(policy, "read", "secrets/public.txt").effect, "allow");
});

test("override layers preserve base rules and apply later session rules last", () => {
  const defaults = PermissionPolicy.fromRules([rule("read", "*", "allow")]);
  const agent = PermissionPolicy.override(defaults, [rule("read", "secrets/*", "deny")]);
  const session = PermissionPolicy.override(agent, [rule("read", "secrets/public.txt", "allow")]);
  assert.equal(PermissionPolicy.evaluate(session, "read", "src/a.ts").effect, "allow");
  assert.equal(PermissionPolicy.evaluate(session, "read", "secrets/private.txt").effect, "deny");
  assert.equal(PermissionPolicy.evaluate(session, "read", "secrets/public.txt").effect, "allow");
});

test("fallback settles ask only and cannot override an explicit allow or deny", () => {
  const savedAllow = PermissionPolicy.fromRules([rule("read", "*", "allow")]);
  const savedDeny = PermissionPolicy.fromRules([rule("read", "*", "deny")]);
  const baseAsk = PermissionPolicy.fromRules([rule("read", "*", "ask")]);
  const baseAllow = PermissionPolicy.fromRules([rule("read", "*", "allow")]);
  const baseDeny = PermissionPolicy.fromRules([rule("read", "*", "deny")]);

  assert.equal(PermissionPolicy.evaluate(PermissionPolicy.fallback(baseAsk, savedAllow), "read", "file").effect, "allow");
  assert.equal(PermissionPolicy.evaluate(PermissionPolicy.fallback(baseAllow, savedDeny), "read", "file").effect, "allow");
  assert.equal(PermissionPolicy.evaluate(PermissionPolicy.fallback(baseDeny, savedAllow), "read", "file").effect, "deny");
});

test("multi-resource evaluation uses deny > ask > allow", () => {
  const policy = PermissionPolicy.fromRules([
    rule("read", "safe/*", "allow"),
    rule("read", "private/*", "deny"),
  ]);
  assert.equal(PermissionPolicy.evaluateAll(policy, "read", ["safe/a", "safe/b"]), "allow");
  assert.equal(PermissionPolicy.evaluateAll(policy, "read", ["safe/a", "unknown"]), "ask");
  assert.equal(PermissionPolicy.evaluateAll(policy, "read", ["safe/a", "private/key"]), "deny");
  assert.equal(PermissionPolicy.evaluateAll(policy, "read", []), "allow");
});

test("path matching follows local, machine and Windows filesystem case rules", () => {
  const allowUpper = PermissionPolicy.fromRules([rule("read", "/Project/README.md", "allow")]);
  assert.equal(PermissionPolicy.evaluate(allowUpper, "read", "/project/readme.md", { caseInsensitive: true }).effect, "allow");
  assert.equal(PermissionPolicy.evaluate(allowUpper, "read", "/project/readme.md", { caseInsensitive: false }).effect, "ask");

  const machine = PermissionPolicy.fromRules([rule("read", "mac:/Users/Alice/File.ts", "allow")]);
  assert.equal(PermissionPolicy.evaluate(machine, "read", "mac:/users/alice/file.ts", {
    machineCaseInsensitive: () => true,
  }).effect, "allow");
  assert.equal(PermissionPolicy.evaluate(machine, "read", "mac:/users/alice/file.ts", {
    machineCaseInsensitive: () => false,
  }).effect, "ask");

  const windows = PermissionPolicy.fromRules([rule("read", "C:/Users/Alice/File.ts", "allow")]);
  assert.equal(PermissionPolicy.evaluate(windows, "read", "C:/users/alice/file.ts", { caseInsensitive: false }).effect, "allow");

  const workspace = PermissionPolicy.fromRules([rule("read", "wrk_local:/Users/Alice/File.ts", "allow")]);
  assert.equal(PermissionPolicy.evaluate(workspace, "read", "wrk_local:/users/alice/file.ts", { caseInsensitive: true }).effect, "ask");
});

test("whole-action denial is true only for a universal deny", () => {
  const blanket = PermissionPolicy.fromRules([rule("bash", "*", "deny")]);
  const narrow = PermissionPolicy.fromRules([rule("bash", "rm *", "deny")]);
  assert.equal(PermissionPolicy.isActionDenied(blanket, "bash"), true);
  assert.equal(PermissionPolicy.isActionDenied(narrow, "bash"), false);
  assert.equal(PermissionPolicy.hasDeny(narrow, "bash"), true);
  assert.equal(PermissionPolicy.hasDeny(PermissionPolicy.empty, "bash"), false);
});

test("relevant rules and scoped rules preserve only live matching constraints", () => {
  const policy = PermissionPolicy.fromRules([
    rule("read", "secret/*", "deny"),
    rule("write", "*", "ask"),
    rule("read", "*", "ask"),
  ]);
  assert.deepEqual(PermissionPolicy.relevant(policy, "read"), [
    rule("read", "secret/*", "deny"),
    rule("read", "*", "ask"),
  ]);
  assert.deepEqual(PermissionPolicy.scopedRules(policy, "read"), []);
  assert.deepEqual(PermissionPolicy.scopedRules(
    PermissionPolicy.fromRules([rule("read", "secret/*", "deny")]),
    "read",
  ), [rule("read", "secret/*", "deny")]);
});

test("universal resource patterns include stars and optional trailing resource suffix", () => {
  for (const pattern of ["*", "**", "***", "* *", "** *"]) {
    assert.equal(PermissionPolicy.isUniversalPattern(pattern), true);
  }
  for (const pattern of ["", "read", "secret/*", "* secret"]) {
    assert.equal(PermissionPolicy.isUniversalPattern(pattern), false);
  }
});
