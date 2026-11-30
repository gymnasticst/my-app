import assert from "node:assert/strict";
import test from "node:test";
import { compareVersions, isValidVersion } from "../src/cli/commands/maintenance.js";

test("upgrade: accepts real semantic versions and rejects shell payloads", () => {
  assert.equal(isValidVersion("0.1.0"), true);
  assert.equal(isValidVersion("v1.2.3-beta.1+build.7"), true);
  assert.equal(isValidVersion("1.2.3; touch /tmp/pwned"), false);
  assert.equal(isValidVersion("latest"), false);
  assert.equal(isValidVersion("1.2"), false);
});

test("upgrade: compares release and prerelease versions correctly", () => {
  assert.equal(compareVersions("1.0.0", "1.0.0-beta.1"), 1);
  assert.equal(compareVersions("1.0.0-alpha.2", "1.0.0-alpha.10"), -1);
  assert.equal(compareVersions("1.0.0-beta", "1.0.0-beta.2"), -1);
  assert.equal(compareVersions("1.2.3", "1.2.2"), 1);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
  assert.throws(() => compareVersions("latest", "1.0.0"), /Invalid semantic version/);
});
