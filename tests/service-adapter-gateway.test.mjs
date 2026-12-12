import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { createAdapterAuthorizer, createAdapterCredential } from "../service/adapter-auth.mjs";
import { createAdapterGateway } from "../service/adapter-gateway.mjs";
import { createDraftStore } from "../service/draft-store.mjs";
import { candidate } from "./fixtures/expertise-candidates.mjs";

const bytes = (value) => Buffer.from(JSON.stringify(value));

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const reader = createAdapterCredential(["expertise:search"]);
  const writer = createAdapterCredential(["expertise:stage"]);
  const authorizer = createAdapterAuthorizer([reader.record, writer.record]);
  const requests = [];
  const gateway = createAdapterGateway({
    authorizer,
    drafts: createDraftStore(db),
    search: (request) => {
      requests.push(request);
      return { status: "ok", results: [] };
    },
  });
  return { db, reader, writer, gateway, requests };
}

test("enforces scopes before calling search or staging a draft", async (t) => {
  const { db, reader, writer, gateway, requests } = fixture(t);
  const draft = bytes({ idempotencyKey: "00000000-0000-4000-8000-000000000001", candidate });
  assert.deepEqual(await gateway.handle({ credential: reader.credential, operation: "stage", body: draft }),
    { status: "unauthorized" });
  assert.deepEqual(await gateway.handle({ credential: writer.credential, operation: "search", body: bytes({ query: "x" }) }),
    { status: "unauthorized" });
  assert.deepEqual(await gateway.handle({ credential: writer.credential, operation: "read", body: bytes({ id: "x" }) }),
    { status: "unauthorized" });
  for (const operation of ["approve", "publish", "handoffs:search"]) {
    assert.deepEqual(await gateway.handle({ credential: writer.credential, operation, body: draft }),
      { status: "unauthorized" });
  }
  assert.equal(requests.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM expertise_drafts").get().count, 0);
  assert.equal((await gateway.handle({ credential: writer.credential, operation: "stage", body: draft })).status, "staged");
});

test("validates paginated read input before calling the approved-record reader", async (t) => {
  const { reader } = fixture(t);
  let calls = 0;
  const gateway = createAdapterGateway({
    authorizer: createAdapterAuthorizer([reader.record]),
    drafts: { stage() {} },
    search() {},
    read(request) { calls++; return { status: "ok", id: request.id }; },
  });
  for (const request of [
    { id: "x", collection: "handoffs" },
    { id: "x", offset: 1 },
    { id: "x", offset: -1 },
    { id: "x", contentHash: "bad" },
    { id: "x\u0000" },
  ]) {
    assert.deepEqual(await gateway.handle({ credential: reader.credential, operation: "read", body: bytes(request) }),
      { status: "invalid-request" });
  }
  assert.equal(calls, 0);
  assert.deepEqual(await gateway.handle({ credential: reader.credential, operation: "read", body: bytes({ id: "x" }) }),
    { status: "ok", id: "x" });
  assert.equal(calls, 1);
});

test("defaults to hybrid and prevents clients from selecting collections or embeddings", async (t) => {
  const { reader, gateway, requests } = fixture(t);
  assert.equal((await gateway.handle({
    credential: reader.credential, operation: "search", body: bytes({ query: "SQLite" }),
  })).status, "ok");
  assert.deepEqual(requests, [{ query: "SQLite", limit: 5, mode: "hybrid" }]);
  for (const request of [
    { query: "SQLite", collection: "handoffs" },
    { query: "SQLite", queryVector: [1, 0] },
    { query: "SQLite", modelId: "untrusted" },
    { query: "SQLite", mode: "other" },
    { query: "SQLite", limit: 100 },
    { query: "a\u0000" },
  ]) {
    assert.deepEqual(await gateway.handle({ credential: reader.credential, operation: "search", body: bytes(request) }),
      { status: "invalid-request" });
  }
  assert.equal(requests.length, 1);
});

test("redacts unexpected callback failures", async (t) => {
  const { reader } = fixture(t);
  const gateway = createAdapterGateway({
    authorizer: createAdapterAuthorizer([reader.record]),
    drafts: { stage() { throw new Error("private diagnostic"); } },
    search() { throw new Error("private diagnostic"); },
  });
  assert.deepEqual(await gateway.handle({
    credential: reader.credential, operation: "search", body: bytes({ query: "x" }),
  }), { status: "unavailable" });
});
