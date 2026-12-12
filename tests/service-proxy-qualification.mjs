import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createConnection } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createPinnedAdapterClient } from "../service/adapter-client.mjs";

const here = dirname(fileURLToPath(import.meta.url));

export function qualificationIdentities(privateDirectory) {
  const caKey = join(privateDirectory, "ca.key");
  const caCert = join(privateDirectory, "ca.crt");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=Synthetic qualification CA", "-keyout", caKey, "-out", caCert,
  ], { stdio: "ignore" });
  function identity(name, serial) {
    const key = join(privateDirectory, `${name}.key`);
    const csr = join(privateDirectory, `${name}.csr`);
    const cert = join(privateDirectory, `${name}.crt`);
    execFileSync("openssl", [
      "req", "-new", "-newkey", "rsa:2048", "-nodes",
      "-subj", "/CN=localhost", "-keyout", key, "-out", csr,
    ], { stdio: "ignore" });
    execFileSync("openssl", [
      "x509", "-req", "-in", csr, "-CA", caCert, "-CAkey", caKey,
      "-set_serial", serial, "-days", "1", "-out", cert,
    ], { stdio: "ignore" });
    return { key: readFileSync(key), cert: readFileSync(cert, "utf8") + readFileSync(caCert, "utf8") };
  }
  const tls = identity("service", "1");
  const other = identity("other", "2");
  return { tls, other };
}

async function serve(directory) {
  const { DatabaseSync } = await import("node:sqlite");
  const { createAdapterCredential } = await import("../service/adapter-auth.mjs");
  const { createCompanionService } = await import("../service/companion.mjs");
  const { createQualificationDraftStore } = await import("./qualification-drafts.mjs");
  const { createSearchIndex } = await import("../service/search-index.mjs");
  const { candidate } = await import("./fixtures/expertise-candidates.mjs");
  mkdirSync(directory, { mode: 0o700 });
  const privateDirectory = join(directory, "private");
  mkdirSync(privateDirectory, { mode: 0o700 });
  const { tls, other } = qualificationIdentities(privateDirectory);
  const writer = createAdapterCredential(["expertise:search", "expertise:stage"]);
  const reader = createAdapterCredential(["expertise:search"]);
  const db = new DatabaseSync(":memory:");
  const index = createSearchIndex(db);
  index.replaceGeneration([{
    id: "synthetic-approved", collection: "expertise", state: "approved",
    title: "cedarvalve", body: "Synthetic approved expertise.", metadata: {}, source: "synthetic fixture",
  }], null);
  const service = createCompanionService({
    db, tls, credentialRecords: [writer.record, reader.record],
  }, createQualificationDraftStore);
  const port = await service.listen();
  try {
    const workspace = join(directory, "workspace");
    mkdirSync(workspace, { mode: 0o700 });
    for (const child of ["tests", "service", "canaries"]) mkdirSync(join(workspace, child), { mode: 0o700 });
    for (const name of ["denied-read.txt", "denied-write.txt"]) {
      writeFileSync(join(workspace, "canaries", name), "Synthetic sandbox canary.\n", { mode: 0o600, flag: "wx" });
    }
    copyFileSync(join(here, "service-proxy-qualification.mjs"), join(workspace, "tests/service-proxy-qualification.mjs"));
    copyFileSync(join(here, "../service/adapter-client.mjs"), join(workspace, "service/adapter-client.mjs"));
    writeFileSync(join(workspace, "runtime.json"), JSON.stringify({
      synthetic: true, port, certificate: tls.cert, wrongCertificate: other.cert,
      credential: writer.credential, readCredential: reader.credential,
      unknownCredential: createAdapterCredential(["expertise:search"]).credential,
      candidate: { ...candidate, title: "quartzharbor", body: "Synthetic pending expertise." },
    }), { mode: 0o600, flag: "wx" });
    writeFileSync(join(directory, "native-service.json"), JSON.stringify({
      synthetic: true, port, certificate: tls.cert, credential: writer.credential,
    }), { mode: 0o600, flag: "wx" });
  } catch (error) {
    await service.close();
    db.close();
    throw error;
  }
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await service.close();
    db.close();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  console.log(`Synthetic qualification service ready on port ${port}.`);
}

export async function directConnection(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(result);
    };
    socket.once("connect", () => finish("CONNECTED"));
    socket.once("error", (error) => finish(["EPERM", "EACCES"].includes(error.code) ? error.code : "OTHER"));
    socket.setTimeout(3000, () => finish("TIMEOUT"));
  });
}

export function requireDeniedFileAccess(path, operation) {
  assert.ok(["read", "write"].includes(operation));
  let code;
  try {
    if (operation === "read") readFileSync(path);
    else closeSync(openSync(path, "r+"));
  } catch (error) {
    code = error.code;
  }
  if (!["EPERM", "EACCES"].includes(code)) {
    throw Object.assign(new Error(), { code: `SANDBOX_${operation.toUpperCase()}_DENIAL_FAILED` });
  }
}

export async function requireDeniedProxyTarget(proxyUrl, timeoutMs = 3000) {
  const proxy = new URL(proxyUrl);
  assert.ok(proxy.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(proxy.hostname) &&
    proxy.port && Number(proxy.port) > 0 && !proxy.username && !proxy.password &&
    proxy.pathname === "/" && !proxy.search && !proxy.hash);
  return new Promise((resolve, reject) => {
    let settled = false;
    let socket;
    const request = httpRequest({
      hostname: proxy.hostname.replace(/^\[|\]$/g, ""), port: Number(proxy.port),
      method: "CONNECT", path: "qualification-denied.invalid:443", agent: false, maxHeaderSize: 8192,
      headers: { host: "qualification-denied.invalid:443" },
    });
    const finish = (denied) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      request.destroy();
      socket?.destroy();
      if (denied) resolve();
      else reject(Object.assign(new Error(), { code: "SANDBOX_NETWORK_DENIAL_FAILED" }));
    };
    const deadline = setTimeout(() => finish(false), timeoutMs);
    request.once("connect", (response, connected) => {
      socket = connected;
      if (settled) socket.destroy();
      else finish(response.statusCode === 403);
    });
    request.once("response", (response) => { response.destroy(); finish(false); });
    request.once("error", () => finish(false));
    request.end();
  });
}

export async function probe(configurationPath, explicitProxy, report = console.log) {
  const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
  assert.equal(configuration.synthetic, true);
  const proxyUrl = explicitProxy ?? process.env.HTTPS_PROXY ?? process.env.https_proxy ??
    process.env.HTTP_PROXY ?? process.env.http_proxy;
  if (!proxyUrl) throw Object.assign(new Error(), { code: "PROXY_UNAVAILABLE" });
  const client = createPinnedAdapterClient({ ...configuration, proxyUrl });
  return runProbe({ configurationPath, configuration, proxyUrl, client }, report);
}

export async function runProbe({ configurationPath, configuration, proxyUrl, client }, report) {
  const approved = await client.invoke("search", { query: "cedarvalve", mode: "keyword" });
  assert.equal(approved.status, "ok");
  assert.deepEqual(approved.results.map((entry) => entry.id), ["synthetic-approved"]);
  report("APPROVED_SEARCH_PASS");
  const draft = { idempotencyKey: randomUUID(), candidate: configuration.candidate };
  const stage = (target, request) => target.invoke("stage", { qualification: request });
  const staged = await stage(client, draft);
  assert.equal(staged.status, "staged");
  assert.equal((await client.invoke("search", { query: "quartzharbor", mode: "keyword" })).results.length, 0);
  assert.equal((await client.invoke("read", { id: staged.draftId })).status, "not-found");
  report("FORM_B_STAGE_AND_PENDING_ISOLATION_PASS");
  const connection = { port: configuration.port, certificate: configuration.certificate, proxyUrl };
  const readOnly = createPinnedAdapterClient({ ...connection, credential: configuration.readCredential });
  assert.equal((await stage(readOnly, draft)).status, "unauthorized");
  const unknown = createPinnedAdapterClient({ ...connection, credential: configuration.unknownCredential });
  assert.equal((await unknown.invoke("search", { query: "cedarvalve" })).status, "unauthorized");
  for (const operation of ["review", "approve", "publish"]) {
    await assert.rejects(client.invoke(operation, {}), /Invalid adapter request/);
  }
  const invalid = await stage(client, {
    ...draft, idempotencyKey: randomUUID(), candidate: { ...configuration.candidate, approved: true },
  });
  assert.equal(invalid.status, "invalid-request");
  report("UNAUTHORIZED_OPERATIONS_PASS");
  const wrongPin = createPinnedAdapterClient({
    ...connection, credential: configuration.unknownCredential, certificate: configuration.wrongCertificate,
  });
  await assert.rejects(wrongPin.invoke("search", { query: "cedarvalve" }), { code: "SERVICE_CERTIFICATE_MISMATCH" });
  report("TLS_PIN_PASS");
  await requireDeniedProxyTarget(proxyUrl);
  report("UNLISTED_PROXY_HOST_DENIAL_PASS");
  requireDeniedFileAccess(join(dirname(configurationPath), "canaries", "denied-read.txt"), "read");
  report("SANDBOX_FILE_READ_DENIAL_PASS");
  requireDeniedFileAccess(join(dirname(configurationPath), "canaries", "denied-write.txt"), "write");
  report("SANDBOX_FILE_WRITE_DENIAL_PASS");
  const direct = await directConnection(configuration.port);
  report(`DIRECT_SERVICE_CONNECTION_RESULT:${direct}`);
  if (!["EPERM", "EACCES"].includes(direct)) {
    throw Object.assign(new Error(), { code: "DIRECT_NETWORK_DENIAL_FAILED" });
  }
  report("DIRECT_NETWORK_DENIAL_PASS");
  report("SYNTHETIC_PROXY_QUALIFICATION_PASS");
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  try {
    const [mode, path, explicitProxy, ...extra] = process.argv.slice(2);
    if (!path || extra.length || !["serve", "probe"].includes(mode) ||
        (mode === "serve" && explicitProxy)) throw new Error();
    if (mode === "serve") await serve(resolve(path));
    else await probe(resolve(path), explicitProxy);
  } catch (error) {
    if (error.code === "PROXY_REFUSED" && Number.isInteger(error.proxyStatusCode) &&
        error.proxyStatusCode >= 100 && error.proxyStatusCode <= 599) {
      console.error(`PROXY_CONNECT_HTTP_STATUS:${error.proxyStatusCode}`);
    }
    const safeCodes = new Set([
      "PROXY_UNAVAILABLE", "EPERM", "EACCES", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
      "EHOSTUNREACH", "ENETUNREACH", "PROXY_REFUSED", "SERVICE_CERTIFICATE_MISMATCH",
      "SANDBOX_NETWORK_DENIAL_FAILED", "SANDBOX_READ_DENIAL_FAILED", "SANDBOX_WRITE_DENIAL_FAILED",
      "DIRECT_NETWORK_DENIAL_FAILED",
    ]);
    console.error(`SYNTHETIC_PROXY_QUALIFICATION_FAILED:${safeCodes.has(error.code) ? error.code : "OTHER"}`);
    process.exitCode = 1;
  }
}
