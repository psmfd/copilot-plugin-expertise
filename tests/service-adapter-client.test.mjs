import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { connect, createServer as createTcpServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { createPinnedAdapterClient } from "../service/adapter-client.mjs";
import { createAdapterCredential } from "../service/adapter-auth.mjs";
import { createAdapterServer } from "../service/adapter-server.mjs";
import { createCompanionService } from "../service/companion.mjs";

function certificates(t) {
  const directory = mkdtempSync(join(tmpdir(), "expertise-tls-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const caKey = join(directory, "ca.key");
  const caCert = join(directory, "ca.crt");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=Synthetic test CA", "-keyout", caKey, "-out", caCert,
  ], { stdio: "ignore" });
  const make = (name) => {
    const key = join(directory, `${name}.key`);
    const cert = join(directory, `${name}.crt`);
    const csr = join(directory, `${name}.csr`);
    execFileSync("openssl", [
      "req", "-new", "-newkey", "rsa:2048", "-nodes",
      "-subj", "/CN=localhost", "-keyout", key, "-out", csr,
    ], { stdio: "ignore" });
    execFileSync("openssl", [
      "x509", "-req", "-in", csr, "-CA", caCert, "-CAkey", caKey,
      "-set_serial", name === "service" ? "1" : "2", "-days", "1", "-out", cert,
    ], { stdio: "ignore" });
    return { key: readFileSync(key), cert: readFileSync(cert, "utf8") + readFileSync(caCert, "utf8") };
  };
  return [make("service"), make("impostor")];
}

async function connectProxy(t, targetPort, { refuse = false, upstreamPort = targetPort, statusCode = 403 } = {}) {
  const requests = [];
  const sockets = new Set();
  const server = createHttpServer((_request, response) => response.writeHead(405).end());
  server.on("connect", (request, downstream, head) => {
    sockets.add(downstream);
    downstream.on("error", () => {});
    requests.push({ target: request.url, headers: request.headers });
    if (refuse || request.url !== `127.0.0.1:${targetPort}` || head.length) {
      downstream.end(`HTTP/1.1 ${statusCode} Untrusted proxy detail\r\nX-Proxy-Detail: hidden\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    const upstream = connect(upstreamPort, "127.0.0.1", () => {
      downstream.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      downstream.pipe(upstream).pipe(downstream);
    });
    sockets.add(upstream);
    upstream.on("error", () => downstream.destroy());
    downstream.on("close", () => upstream.destroy());
    upstream.on("close", () => downstream.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return { proxyUrl: `http://127.0.0.1:${server.address().port}`, requests };
}

test("sends adapter requests only to the pinned TLS service", async (t) => {
  const [identity, impostor] = certificates(t);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  const received = [];
  const server = createAdapterServer({
    async handle(request) { received.push(request); return { status: "ok", results: [] }; },
  }, { tls: identity });
  const port = await server.listen();
  t.after(() => server.close());
  const client = createPinnedAdapterClient({ port, certificate: identity.cert, credential });
  assert.deepEqual(await client.invoke("search", { query: "synthetic" }), { status: "ok", results: [] });
  assert.equal(received[0].credential, credential);
  assert.equal(received[0].operation, "search");

  const wrongPin = createPinnedAdapterClient({ port, certificate: impostor.cert, credential });
  await assert.rejects(wrongPin.invoke("search", { query: "synthetic" }), /unavailable/);
  assert.equal(received.length, 1);
});

test("rejects a spoofed service before it receives a credential", async (t) => {
  const [identity, impostor] = certificates(t);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  let received = false;
  const server = createAdapterServer({
    async handle() { received = true; return { status: "ok" }; },
  }, { tls: impostor });
  const port = await server.listen();
  t.after(() => server.close());
  const client = createPinnedAdapterClient({ port, certificate: identity.cert, credential });
  await assert.rejects(client.invoke("search", { query: "synthetic" }), /unavailable/);
  assert.equal(received, false);
  await assert.rejects(client.invoke("approve", {}), /Invalid adapter request/);
});

test("service composition refuses to start without a TLS identity", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  assert.throws(() => createCompanionService({ db, credentialRecords: [] }), /TLS identity/);
});

test("proxy refusal and substituted certificates never fall back or disclose a credential", async (t) => {
  const [identity, impostor] = certificates(t);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  let received = 0;
  const service = createAdapterServer({
    async handle() { received++; return { status: "ok", results: [] }; },
  }, { tls: identity });
  const port = await service.listen();
  t.after(() => service.close());
  const spoof = createAdapterServer({
    async handle() { received++; return { status: "ok", results: [] }; },
  }, { tls: impostor });
  const spoofPort = await spoof.listen();
  t.after(() => spoof.close());
  for (const options of [{ refuse: true }, { upstreamPort: spoofPort }, {}]) {
    const proxy = await connectProxy(t, port, options);
    const client = createPinnedAdapterClient({
      port, credential, certificate: options.upstreamPort ? identity.cert : impostor.cert,
      proxyUrl: proxy.proxyUrl,
    });
    await assert.rejects(client.invoke("search", { query: "synthetic" }), /unavailable/);
    assert.equal(proxy.requests.length, 1);
    assert.equal(received, 0);
    assert.equal(proxy.requests[0].headers.authorization, undefined);
  }
});

test("proxy refusal exposes only a bounded HTTP status without following redirects or sending credentials", async (t) => {
  const [identity] = certificates(t);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  for (const statusCode of [302, 403, 407, 900]) {
    const proxy = await connectProxy(t, 1, { refuse: true, statusCode });
    const client = createPinnedAdapterClient({ port: 1, certificate: identity.cert, credential, proxyUrl: proxy.proxyUrl });
    await assert.rejects(client.invoke("search", { query: "synthetic" }), (error) => {
      assert.equal(error.message, "Expertise service unavailable.");
      assert.equal(error.code, "PROXY_REFUSED");
      assert.equal(error.proxyStatusCode, statusCode <= 599 ? statusCode : undefined);
      assert.doesNotMatch(JSON.stringify(error), /Untrusted proxy detail|hidden/);
      return true;
    });
    assert.equal(proxy.requests.length, 1);
    assert.equal(proxy.requests[0].headers.authorization, undefined);
    assert.equal(proxy.requests[0].headers["proxy-authorization"], undefined);
  }
});

test("one deadline bounds proxy negotiation, TLS handshake and response completion", async (t) => {
  const [identity] = certificates(t);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  for (const phase of ["connect", "tls", "response"]) {
    await t.test(phase, async (t) => {
      const sockets = new Set();
      const silent = createTcpServer((socket) => {
        sockets.add(socket);
        socket.on("error", () => {});
      });
      await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
      t.after(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise((resolve) => silent.close(resolve));
      });
      let port = silent.address().port;
      let proxyUrl = `http://127.0.0.1:${port}`;
      if (phase === "response") {
        const service = createHttpsServer(identity, (_request, response) => {
          response.writeHead(200, { "content-type": "application/json" });
          response.write('{"padding":"');
          const trickle = setInterval(() => response.write("x"), 20);
          response.once("close", () => clearInterval(trickle));
        });
        await new Promise((resolve) => service.listen(0, "127.0.0.1", resolve));
        port = service.address().port;
        t.after(() => new Promise((resolve) => service.close(resolve)));
      }
      if (phase !== "connect") ({ proxyUrl } = await connectProxy(t, port));
      const client = createPinnedAdapterClient({ port, certificate: identity.cert, credential, proxyUrl, timeoutMs: 200 });
      await assert.rejects(client.invoke("search", { query: "synthetic" }), { code: "ETIMEDOUT" });
    });
  }
});

test("proxy transport bounds requests before connecting and rejects oversized responses", async (t) => {
  const [identity] = certificates(t);
  const service = createAdapterServer({
    async handle() { return { status: "ok", padding: "x".repeat(40_000) }; },
  }, { tls: identity });
  const port = await service.listen();
  t.after(() => service.close());
  const proxy = await connectProxy(t, port);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  const client = createPinnedAdapterClient({ port, certificate: identity.cert, credential, proxyUrl: proxy.proxyUrl });
  await assert.rejects(client.invoke("search", { query: "x".repeat(512 * 1024) }), /Invalid adapter request/);
  assert.equal(proxy.requests.length, 0);
  await assert.rejects(client.invoke("search", { query: "synthetic" }), /unavailable/);
  assert.equal(proxy.requests.length, 1);
});

test("proxy configuration rejects remote targets, credentials and URL suffixes", (t) => {
  const [identity] = certificates(t);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  for (const proxyUrl of [
    "http://example.com:8080", "http://127.0.0.1:0", "https://127.0.0.1:8080",
    "http://user:password@127.0.0.1:8080",
    "http://127.0.0.1:8080/path", "http://127.0.0.1:8080/?query", "http://127.0.0.1:8080/#fragment",
  ]) {
    assert.throws(() => createPinnedAdapterClient({ port: 1, certificate: identity.cert, credential, proxyUrl }),
      /Invalid adapter configuration/);
  }
});

test("loopback HTTP proxies require an explicit non-default port", (t) => {
  const [identity] = certificates(t);
  const credential = createAdapterCredential(["expertise:search"]).credential;
  for (const host of ["127.0.0.1", "[::1]"]) {
    const client = (suffix) => createPinnedAdapterClient({
      port: 1, certificate: identity.cert, credential, proxyUrl: `http://${host}${suffix}`,
    });
    for (const suffix of ["", ":80", ":0"]) {
      assert.throws(() => client(suffix), /Invalid adapter configuration/);
    }
    assert.doesNotThrow(() => client(":8080"));
  }
});
