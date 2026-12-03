import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";

const helper = resolve("scripts/path.sh");
const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

function prependPath(path: string, directory: string) {
  const script = [
    `source ${quote(helper)}`,
    `PATH=${quote(path)}`,
    `prepend_path ${quote(directory)}`,
    'printf "%s\\n" "$PATH"',
  ].join("\n");
  const result = spawnSync("/bin/bash", ["-c", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trimEnd();
}

test("installer PATH helper moves an existing local bin directory ahead of old global binaries", () => {
  assert.equal(
    prependPath("/usr/local/bin:/home/user/.local/bin:/usr/bin", "/home/user/.local/bin"),
    "/home/user/.local/bin:/usr/local/bin:/usr/bin",
  );
});

test("installer PATH helper does not duplicate the selected directory when already first", () => {
  assert.equal(
    prependPath("/home/user/.local/bin:/usr/local/bin:/usr/bin", "/home/user/.local/bin"),
    "/home/user/.local/bin:/usr/local/bin:/usr/bin",
  );
});

test("installer PATH helper preserves directories containing spaces", () => {
  assert.equal(
    prependPath("/usr/bin:/opt/Code Agent/bin:/bin", "/opt/Code Agent/bin"),
    "/opt/Code Agent/bin:/usr/bin:/bin",
  );
});
