import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { directConnection, requireDeniedFileAccess, requireDeniedProxyTarget } from "./service-proxy-qualification.mjs";

test("file controls reject accessible files and missing canaries instead of reporting denial", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "expertise-canary-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "canary.txt");
  writeFileSync(path, "Synthetic canary.\n", { mode: 0o600 });
  for (const operation of ["read", "write"]) {
    for (const target of [path, join(directory, "missing.txt")]) {
      assert.throws(() => requireDeniedFileAccess(target, operation), {
        code: `SANDBOX_${operation.toUpperCase()}_DENIAL_FAILED`,
      });
    }
  }
});

test("file controls accept real access denial", { skip: process.getuid?.() === 0 }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), "expertise-denial-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "canary.txt");
  writeFileSync(path, "Synthetic canary.\n", { mode: 0o600 });
  chmodSync(path, 0o000);
  assert.doesNotThrow(() => requireDeniedFileAccess(path, "read"));
  assert.doesNotThrow(() => requireDeniedFileAccess(path, "write"));
  chmodSync(path, 0o600);
});

test("network control requires an explicit proxy denial without credentials or application bytes", async (t) => {
  for (const status of [403, 200, 502]) {
    const requests = [];
    const sockets = new Set();
    const server = createServer();
    server.on("connect", (request, socket, head) => {
      sockets.add(socket);
      socket.on("error", () => {});
      requests.push({ request, head });
      socket.end(`HTTP/1.1 ${status} Synthetic\r\nContent-Length: 0\r\n\r\n`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    });
    const result = requireDeniedProxyTarget(`http://127.0.0.1:${server.address().port}`);
    if (status === 403) await result;
    else await assert.rejects(result, { code: "SANDBOX_NETWORK_DENIAL_FAILED" });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].request.url, "qualification-denied.invalid:443");
    assert.equal(requests[0].request.headers.authorization, undefined);
    assert.equal(requests[0].request.headers["proxy-authorization"], undefined);
    assert.equal(requests[0].head.length, 0);
  }
});

test("network control cannot treat timeout or socket refusal as policy enforcement", async (t) => {
  const sockets = new Set();
  const server = createServer();
  server.on("connect", (_request, socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  async function closeListener() {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
  t.after(closeListener);
  const port = server.address().port;
  const started = performance.now();
  await assert.rejects(requireDeniedProxyTarget(`http://127.0.0.1:${port}`, 50), {
    code: "SANDBOX_NETWORK_DENIAL_FAILED",
  });
  assert.ok(performance.now() - started >= 40, "the unanswered CONNECT must reach its deadline");
  await closeListener();
  await assert.rejects(requireDeniedProxyTarget(`http://127.0.0.1:${port}`), {
    code: "SANDBOX_NETWORK_DENIAL_FAILED",
  });
});

test("direct connection control distinguishes permitted access from policy denial", async (t) => {
  const sockets = new Set();
  const server = createServer();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  assert.equal(await directConnection(server.address().port), "CONNECTED");
});

test("a write-only canary fails the denial control without being truncated", { skip: process.getuid?.() === 0 }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), "expertise-write-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "canary.txt");
  writeFileSync(path, "unchanged", { mode: 0o200 });
  assert.doesNotThrow(() => requireDeniedFileAccess(path, "read"));
  assert.throws(() => requireDeniedFileAccess(path, "write"), { code: "SANDBOX_WRITE_DENIAL_FAILED" });
  chmodSync(path, 0o600);
  assert.equal(readFileSync(path, "utf8"), "unchanged");
});
