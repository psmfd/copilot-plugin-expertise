import assert from "node:assert/strict";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { createAdapterAuthorizer, createAdapterCredential } from "../service/adapter-auth.mjs";
import { createAdapterGateway } from "../service/adapter-gateway.mjs";
import { createAdapterServer } from "../service/adapter-server.mjs";
import { createDraftStore } from "../service/draft-store.mjs";
import { createExpertiseSearch } from "../service/expertise-search.mjs";
import { createSearchIndex } from "../service/search-index.mjs";
import { candidate } from "./fixtures/expertise-candidates.mjs";

async function fixture(t) {
  const db = new DatabaseSync(":memory:");
  const reader = createAdapterCredential(["expertise:search"]);
  const writer = createAdapterCredential(["expertise:stage"]);
  const server = createAdapterServer(createAdapterGateway({
    authorizer: createAdapterAuthorizer([reader.record, writer.record]),
    drafts: createDraftStore(db),
    search: () => ({ status: "ok", results: [] }),
  }));
  const port = await server.listen();
  t.after(async () => { await server.close(); db.close(); });
  return { port, reader, writer };
}

function send(port, path, body, credential, extra = {}) {
  return new Promise((resolve, reject) => {
    const call = request({
      host: "127.0.0.1", port, path, method: "POST",
      headers: {
        "content-type": "application/json",
        ...(credential ? { authorization: `Bearer ${credential}` } : {}),
        ...extra,
      },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({
        code: response.statusCode,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      }));
      response.on("error", reject);
    });
    call.on("error", reject);
    call.end(body);
  });
}

test("serves only scoped search and draft operations on loopback", async (t) => {
  const { port, reader, writer } = await fixture(t);
  const search = JSON.stringify({ query: "SQLite" });
  const draft = JSON.stringify({ idempotencyKey: "00000000-0000-4000-8000-000000000001", candidate });
  assert.equal((await send(port, "/v1/expertise/search", search, reader.credential)).code, 200);
  assert.equal((await send(port, "/v1/expertise/search", search, writer.credential)).code, 401);
  assert.equal((await send(port, "/v1/expertise/drafts", draft, reader.credential)).code, 401);
  assert.equal((await send(port, "/v1/expertise/drafts", draft, writer.credential)).body.status, "staged");
  assert.equal((await send(port, "/v1/expertise/approve", draft, writer.credential)).code, 404);
  assert.equal((await send(port, "/v1/expertise/search", search)).code, 401);
});

test("rejects browser origins, alternate hosts, and unexpected content types", async (t) => {
  const { port, reader } = await fixture(t);
  const path = "/v1/expertise/search";
  const body = JSON.stringify({ query: "SQLite" });
  for (const extra of [
    { origin: "https://example.test" },
    { host: `attacker.test:${port}` },
    { "content-type": "text/plain" },
  ]) {
    assert.equal((await send(port, path, body, reader.credential, extra)).code, 404);
  }
});

test("rejects oversized request bodies", async (t) => {
  const { port, writer } = await fixture(t);
  const response = await send(port, "/v1/expertise/drafts", "x".repeat(512 * 1024 + 1), writer.credential);
  assert.equal(response.code, 413);
});

test("searches approved expertise over the adapter transport while drafts remain invisible", async (t) => {
  const db = new DatabaseSync(":memory:");
  const model = { id: "fixture-model", dimensions: 2, tokenizer: "fixture-tokenizer", pipeline: "fixture-pipeline" };
  const index = createSearchIndex(db);
  index.replaceGeneration([{
    collection: "expertise", state: "approved", id: "approved-1", title: "SQLite",
    body: "Approved backup guidance", source: "fixture", vector: [1, 0],
  }], model);
  const credential = createAdapterCredential(["expertise:search", "expertise:stage"]);
  const server = createAdapterServer(createAdapterGateway({
    authorizer: createAdapterAuthorizer([credential.record]),
    drafts: createDraftStore(db),
    search: createExpertiseSearch(index, { model, async embedQuery() { return [1, 0]; } }),
  }));
  const port = await server.listen();
  t.after(async () => { await server.close(); db.close(); });
  const draft = JSON.stringify({ idempotencyKey: "00000000-0000-4000-8000-000000000001", candidate });
  assert.equal((await send(port, "/v1/expertise/drafts", draft, credential.credential)).body.status, "staged");
  const result = await send(port, "/v1/expertise/search", JSON.stringify({ query: "SQLite" }), credential.credential);
  assert.equal(result.code, 200);
  assert.equal(result.body.mode, "hybrid");
  assert.deepEqual(result.body.results.map(({ id }) => id), ["approved-1"]);
  assert.equal(result.body.results[0].excerpt, "Approved backup guidance");
});
