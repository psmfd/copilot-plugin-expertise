import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { syntheticServiceClient } from "../extensions/expertise/service-config.mjs";

test("synthetic configuration requires a private descriptor and current loopback proxy", async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "expertise-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cert = join(dir, "cert");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-keyout", join(dir, "key"), "-out", cert,
  ], { stdio: "ignore" });
  const path = join(dir, "config.json");
  const descriptor = { synthetic: true, port: 12345, certificate: readFileSync(cert, "utf8"),
    credential: `${"0".repeat(8)}-0000-4000-8000-000000000001.${"A".repeat(43)}` };
  writeFileSync(path, JSON.stringify(descriptor), { mode: 0o600 });
  const environment = { HTTPS_PROXY: "http://127.0.0.1:1234" };
  assert.equal(typeof (await syntheticServiceClient(path, environment)).invoke, "function");
  await assert.rejects(syntheticServiceClient(path, {}), /configuration unavailable/);
  await assert.rejects(syntheticServiceClient(path, { HTTPS_PROXY: "http://example.org:1234" }), /configuration unavailable/);
  chmodSync(path, 0o644);
  await assert.rejects(syntheticServiceClient(path, environment), /configuration unavailable/);
  chmodSync(path, 0o600);
  const alias = join(dir, "alias");
  symlinkSync(path, alias);
  await assert.rejects(syntheticServiceClient(alias, environment), /configuration unavailable/);
  writeFileSync(path, JSON.stringify({ ...descriptor, synthetic: false }));
  await assert.rejects(syntheticServiceClient(path, environment), /configuration unavailable/);
});
