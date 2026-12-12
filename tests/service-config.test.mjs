import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { syntheticServiceClient } from "../extensions/expertise/service-config.mjs";

function fixture(t) {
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
  return { dir, descriptor, environment, path };
}

test("synthetic configuration requires a private descriptor and current loopback proxy", async (t) => {
  const { dir, descriptor, environment, path } = fixture(t);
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

test("rejects a private FIFO without waiting for a writer", { skip: process.platform === "win32" }, (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "expertise-fifo-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fifo = join(dir, "descriptor");
  execFileSync("mkfifo", ["-m", "600", fifo]);
  // Bound the child even if a regression blocks the filesystem worker in open().
  const moduleUrl = new URL("../extensions/expertise/service-config.mjs", import.meta.url);
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    const { syntheticServiceClient } = await import(process.argv[1]);
    await assert.rejects(syntheticServiceClient(process.argv[2], { HTTPS_PROXY: "http://127.0.0.1:8080" }),
      /configuration unavailable/);
  `, moduleUrl.href, fifo], { timeout: 3000, killSignal: "SIGKILL" });
});

test("qualification binds the original client, both descriptors and the selected proxy", async (t) => {
  const { dir, descriptor, environment, path } = fixture(t);
  const other = fixture(t).descriptor;
  const client = await syntheticServiceClient(path, environment);
  mkdirSync(join(dir, "workspace"), { mode: 0o700 });
  const runtime = join(dir, "workspace", "runtime.json");
  const put = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  put(runtime, descriptor);
  const context = await client.qualificationContext();
  assert.equal(context.client.invoke, client.invoke);
  assert.equal(context.proxyUrl, environment.HTTPS_PROXY);
  for (const change of [
    { port: 12346 }, { certificate: other.certificate },
    { credential: descriptor.credential.replace(/^0/, "1") }, { synthetic: false },
  ]) {
    put(runtime, { ...descriptor, ...change });
    await assert.rejects(client.qualificationContext(), /configuration unavailable/);
    put(runtime, descriptor);
    put(path, { ...descriptor, ...change });
    await assert.rejects(client.qualificationContext(), /configuration unavailable/);
    put(path, descriptor);
    await client.qualificationContext();
  }
  environment.HTTPS_PROXY = "http://127.0.0.1:9999";
  await assert.rejects(client.qualificationContext(), /configuration unavailable/);
  delete environment.HTTPS_PROXY;
  await assert.rejects(client.qualificationContext(), /configuration unavailable/);
});
