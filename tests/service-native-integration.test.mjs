import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createServiceToolDefinitions } from "../extensions/expertise/service-tools.mjs";
import { createAdapterCredential } from "../service/adapter-auth.mjs";
import { createPinnedAdapterClient } from "../service/adapter-client.mjs";
import { createCompanionService } from "../service/companion.mjs";
import { createSearchIndex } from "../service/search-index.mjs";
import { candidate } from "./fixtures/expertise-candidates.mjs";

test("registered handlers use pinned proxy transport and isolate staged drafts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "expertise-native-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const makeIdentity = (name) => {
    const key = join(dir, `${name}.key`);
    const cert = join(dir, `${name}.crt`);
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=localhost", "-keyout", key, "-out", cert,
    ], { stdio: "ignore" });
    return { key: readFileSync(key), cert: readFileSync(cert, "utf8") };
  };
  const tls = makeIdentity("service");
  const wrong = makeIdentity("wrong");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  createSearchIndex(db).replaceGeneration([{
    id: "approved", collection: "expertise", state: "approved",
    title: "cedarvalve", body: "Synthetic approved expertise.", metadata: {}, source: "fixture",
  }, ...Array.from({ length: 6 }, (_, i) => ({
    id: `code-${i}`, collection: "expertise", state: "approved",
    title: "markup" + "<".repeat(294), body: "<".repeat(320), source: "<".repeat(300),
  }))], null);
  const writer = createAdapterCredential(["expertise:search", "expertise:stage"]);
  const reader = createAdapterCredential(["expertise:search"]);
  const otherWriter = createAdapterCredential(["expertise:stage"]);
  const credentialRecords = [writer.record, reader.record, otherWriter.record];
  assert.throws(() => createCompanionService({ db, tls, credentialRecords, draftPolicy: { maxDrafts: 1 } }),
    /Shared draft capacity/);
  const service = createCompanionService({
    db, tls, credentialRecords, draftPolicy: { maxDrafts: 3, maxDraftsPerAdapter: 1 },
  });
  const port = await service.listen();
  t.after(() => service.close());
  const proxy = createServer();
  const sockets = new Set();
  proxy.on("connect", (request, downstream, head) => {
    sockets.add(downstream);
    downstream.on("error", () => {});
    if (request.url !== `127.0.0.1:${port}` || head.length) {
      downstream.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const upstream = connect(port, "127.0.0.1", () => {
      downstream.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      downstream.pipe(upstream).pipe(downstream);
    });
    sockets.add(upstream);
    upstream.on("error", () => downstream.destroy());
    downstream.on("close", () => upstream.destroy());
    upstream.on("close", () => downstream.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => proxy.close(resolve));
  });
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
  const client = (credential, certificate = tls.cert) =>
    createPinnedAdapterClient({ port, certificate, credential, proxyUrl });
  const definitions = createServiceToolDefinitions(client(writer.credential));
  const call = (name, args) => definitions.find((tool) => tool.name === name).handler(args);
  assert.match(await call("expertise_search", { query: "cedarvalve", mode: "keyword" }), /cedarvalve/);
  assert.match(await call("expertise_read", { id: "approved" }), /Synthetic approved expertise/);
  const markup = await call("expertise_search", { query: "markup", mode: "keyword", limit: 6 });
  const encoded = markup.split("\n")[2];
  assert.ok(Buffer.byteLength(encoded) <= 24_000);
  assert.ok(!encoded.includes("<"));
  const bounded = JSON.parse(encoded);
  assert.deepEqual(bounded.notices, ["results_truncated"]);
  assert.deepEqual(bounded.results.map(({ id }) => id), ["code-0", "code-1", "code-2", "code-3"]);
  const draft = { ...candidate, title: "quartzharbor" };
  const first = await call("expertise_stage_draft", { candidate: draft });
  const key = /retry key ([a-f0-9-]{36})/.exec(first)?.[1];
  assert.ok(key);
  assert.equal(await call("expertise_stage_draft", { candidate: draft, idempotencyKey: key }), first);
  const overLimit = await call("expertise_stage_draft", { candidate: draft });
  assert.equal(overLimit.resultType, "failure");
  assert.match(overLimit.textResultForLlm, /capacity reached/);
  const otherResult = await client(otherWriter.credential).invoke("stage", {
    candidate: draft, idempotencyKey: "00000000-0000-4000-8000-000000000009",
  });
  assert.equal(otherResult.status, "staged");
  assert.equal(await call("expertise_stage_draft", { candidate: draft, idempotencyKey: key }), first);
  const results = await call("expertise_search", { query: "quartzharbor", mode: "keyword" });
  assert.doesNotMatch(results, /quartzharbor/);
  assert.equal((await client(reader.credential).invoke("stage", {
    candidate: draft, idempotencyKey: key,
  })).status, "unauthorized");
  await assert.rejects(client(writer.credential, wrong.cert).invoke("search", { query: "cedarvalve" }));
});
