import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { probeReadiness } from "../scripts/service-state-worker.mjs";
import { createAdapterCredential } from "../service/adapter-auth.mjs";
import { createPinnedAdapterClient } from "../service/adapter-client.mjs";
import { createAdapterServer } from "../service/adapter-server.mjs";
import { initializeDatabase } from "../service/database.mjs";
import { readServiceIdentity, startLifecycle, superviseShutdown } from "../service/lifecycle.mjs";
import { main } from "../service/main.mjs";
import { qualificationIdentities } from "./service-proxy-qualification.mjs";

const host = "127.0.0.1";
const installationId = "00000000-0000-4000-8000-000000000001";

async function reserve(port = 0) {
  const server = createServer();
  server.listen(port, host);
  await once(server, "listening");
  return server;
}

async function release(server) {
  const closed = once(server, "close");
  server.close();
  await closed;
}

function fixture(t) {
  const anchor = mkdtempSync(join(realpathSync(tmpdir()), "service-life-"));
  t.after(() => rmSync(anchor, { recursive: true, force: true }));
  const { tls, other } = qualificationIdentities(anchor);
  for (const name of ["identity", "database", "temporary"]) mkdirSync(join(anchor, name), { mode: 0o700 });
  const layout = {
    certificate: join(anchor, "identity/service.crt"), key: join(anchor, "identity/service.key"),
    database: join(anchor, "database/expertise.sqlite"), temporary: join(anchor, "temporary"),
  };
  const policy = { anchor, installerUid: process.getuid(), inspectAcl: () => true };
  writeFileSync(layout.certificate, tls.cert, { mode: 0o600 });
  writeFileSync(layout.key, tls.key, { mode: 0o600 });
  const { identity } = readServiceIdentity(layout, policy, installationId);
  initializeDatabase(layout.database, policy, identity);
  const start = (port, extra = {}) => startLifecycle(layout, {
    installationId, generation: "one", manifestSha256: "a".repeat(64), port, ...extra,
  }, policy);
  return { layout, start, tls, other, policy };
}

test("direct execution and caller-supplied launch overrides fail closed", async () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../service/main.mjs", import.meta.url)),
    "--port=31337"], { encoding: "utf8", env: { HOME: "/sensitive-path" } });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), "Protected service launcher required.");
  await assert.rejects(main({ layout: {}, config: {}, synthetic: true }), /startup refused/);
});

test("persistent listener rejects host selection and out-of-policy ports", async () => {
  const server = createAdapterServer({ handle() {} });
  assert.throws(() => server.listen(8080, "0.0.0.0"), /Invalid/);
  assert.throws(() => server.listen({ port: 8080, host: "::" }), /Invalid/);
  for (const config of [{ port: 0 }, { port: 443 }, { port: 65536 }, { port: "3000" },
    { port: 3000, host: "::" }, { port: 3000, host: "0.0.0.0" }]) {
    await assert.rejects(startLifecycle({}, config, {}), /startup refused/);
  }
});

test("occupied loopback port refuses fallback, then restarts with no enrolled clients", async t => {
  const { start, tls } = fixture(t);
  const busy = await reserve();
  const port = busy.address().port;
  try { await assert.rejects(start(port), /startup refused/); } finally { await release(busy); }
  const { credential } = createAdapterCredential(["expertise:search"]);
  const client = createPinnedAdapterClient({ port, certificate: tls.cert, credential });
  for (let i = 0; i < 2; i++) {
    const service = await start(port);
    try {
      assert.equal(service.port, port);
      assert.deepEqual(await client.invoke("search", { query: "cedarvalve" }), { status: "unauthorized" });
    } finally {
      const closing = service.close();
      assert.equal(closing, service.close());
      await closing;
    }
  }
});

test("invalid TLS, replacement identity, wrong installation and missing state refuse startup", async t => {
  const { start, layout, tls, other, policy } = fixture(t);
  const reservation = await reserve();
  const port = reservation.address().port;
  await release(reservation);
  const refused = () => assert.rejects(start(port), { message: "Service startup refused." });
  await assert.rejects(start(port, { installationId: "other" }), /startup refused/);
  writeFileSync(layout.key, "malformed");
  await refused();
  writeFileSync(layout.key, other.key);
  await refused();
  writeFileSync(layout.certificate, other.cert);
  await refused();
  writeFileSync(layout.key, tls.key);
  writeFileSync(layout.certificate, tls.cert);
  policy.inspectAcl = () => false;
  await refused();
  policy.inspectAcl = () => true;
  rmSync(layout.database);
  await refused();
  rmSync(layout.temporary, { recursive: true });
  await refused();
  await release(await reserve(port));
});

test("signals bound shutdown even with an incomplete TLS handshake", { timeout: 6000 }, async t => {
  const { start } = fixture(t);
  const reservation = await reserve();
  const port = reservation.address().port;
  await release(reservation);
  const service = await start(port);
  const signals = new EventEmitter();
  const stop = superviseShutdown(service, signals);
  const socket = connect(port, host);
  try {
    await once(socket, "connect");
    socket.write(Buffer.from([0x16, 0x03, 0x03, 0x00, 0x40, 0x01]));
    await delay(75);
    assert.equal(socket.destroyed, false);
    const before = performance.now();
    signals.emit("SIGTERM");
    signals.emit("SIGINT");
    await stop();
    const elapsed = performance.now() - before;
    assert.ok(elapsed >= 900 && elapsed < 4000, "expected forced socket close at the one-second deadline");
    assert.equal(signals.listenerCount("SIGTERM"), 0);
    assert.equal(signals.listenerCount("SIGINT"), 0);
    await release(await reserve(port));
  } finally {
    socket.destroy();
    await stop();
  }
});

test("readiness requires the live startup instance, selected bytes and pinned TLS peer", async t => {
  const { start, layout, policy, tls, other } = fixture(t);
  const reservation = await reserve();
  const port = reservation.address().port;
  await release(reservation);
  const config = { installationId, generation: "one", manifestSha256: "a".repeat(64), port };
  const probe = (extra = {}, timeout = 300) => probeReadiness(layout, policy, { ...config, ...extra }, timeout);
  const file = join(layout.temporary, "ready.json");
  const early = probe({}, 3000);
  await delay(125);
  const one = await start(port);
  let stale;
  try {
    assert.equal(await early, process.pid);
    stale = readFileSync(file);
    for (const mismatch of [{ generation: "two" }, { manifestSha256: "b".repeat(64) }, { installationId: "foreign" }]) {
      await assert.rejects(probe(mismatch));
    }
    writeFileSync(layout.certificate, other.cert);
    await assert.rejects(probe());
    writeFileSync(layout.certificate, tls.cert);
  } finally { await one.close(); }
  const otherListener = await reserve(port);
  const connections = new Set();
  otherListener.on("connection", s => connections.add(s));
  try { await assert.rejects(probe()); }
  finally {
    for (const socket of connections) socket.destroy();
    await release(otherListener);
  }
  const next = await start(port);
  try {
    const fresh = readFileSync(file);
    assert.notDeepEqual(stale, fresh);
    writeFileSync(file, stale);
    await assert.rejects(probe());
    writeFileSync(file, fresh);
    assert.equal(await probe({}, 2000), process.pid);
  } finally { await next.close(); }
});
