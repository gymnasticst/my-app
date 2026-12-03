import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { checkForUpdates } from "../src/util/update-check.js";
import { VERSION } from "../src/brand.js";

test("startup update check fetches the latest version and caches it for 24 hours", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-update-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cachePath = join(directory, "cache", "update-check.json");
  let requests = 0;
  const fetcher: typeof fetch = async () => {
    requests += 1;
    return new Response(JSON.stringify({ version: "0.3.0" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const first = await checkForUpdates("0.2.0", { cachePath, fetcher, now: 100_000 });
  assert.deepEqual(first, {
    currentVersion: "0.2.0",
    latestVersion: "0.3.0",
    updateAvailable: true,
  });
  assert.equal(requests, 1);
  assert.equal(JSON.parse(readFileSync(cachePath, "utf8")).latestVersion, "0.3.0");

  const second = await checkForUpdates("0.2.0", { cachePath, fetcher, now: 101_000 });
  assert.equal(second?.updateAvailable, true);
  assert.equal(requests, 1, "a fresh cache avoids another request");
});

test("startup update check refreshes an expired cache", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-update-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cachePath = join(directory, "cache", "update-check.json");
  let requests = 0;
  const fetcher: typeof fetch = async () => {
    requests += 1;
    return new Response(JSON.stringify({ version: requests === 1 ? "0.2.0" : "0.4.0" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  await checkForUpdates("0.2.0", { cachePath, fetcher, now: 100_000 });
  const refreshed = await checkForUpdates("0.2.0", {
    cachePath,
    fetcher,
    now: 100_000 + 24 * 60 * 60 * 1000 + 1,
  });
  assert.equal(requests, 2);
  assert.equal(refreshed?.latestVersion, "0.4.0");
  assert.equal(refreshed?.updateAvailable, true);
});


test("runtime version is read from the package manifest", () => {
  const manifest = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { version: string };
  assert.equal(VERSION, manifest.version);
});


test("startup rechecks when the previous cache reported no newer version", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "codeagent-update-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cachePath = join(directory, "cache", "update-check.json");
  let requests = 0;
  const fetcher: typeof fetch = async () => {
    requests += 1;
    return new Response(JSON.stringify({ version: requests === 1 ? "0.2.0" : "0.3.0" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const first = await checkForUpdates("0.2.0", { cachePath, fetcher, now: 100_000 });
  assert.equal(first?.updateAvailable, false);
  const second = await checkForUpdates("0.2.0", { cachePath, fetcher, now: 101_000 });
  assert.equal(requests, 2, "a negative cache must not hide a release published since the previous startup");
  assert.equal(second?.latestVersion, "0.3.0");
  assert.equal(second?.updateAvailable, true);
});
