import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { createAdapterAuthorizer, createAdapterCredential } from "../service/adapter-auth.mjs";
import { createAdapterGateway } from "../service/adapter-gateway.mjs";
import { createDraftStore } from "../service/draft-store.mjs";
import { createExpertiseSearch } from "../service/expertise-search.mjs";
import { createSearchIndex } from "../service/search-index.mjs";
import { candidate } from "./fixtures/expertise-candidates.mjs";

const bytes = (value) => Buffer.from(JSON.stringify(value));
const model = { id: "synthetic-v1", dimensions: 2, tokenizer: "tokenizer-v1", pipeline: "pipeline-v1" };
const approved = {
  collection: "expertise", state: "approved", id: "safe",
  title: "SQLite backup", body: "A reviewed backup approach.", source: "fixture", vector: [1, 0],
};

function fixture(t, provider) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const index = createSearchIndex(db);
  index.replaceGeneration([approved], model);
  const credential = createAdapterCredential(["expertise:search", "expertise:stage"]);
  const gateway = createAdapterGateway({
    authorizer: createAdapterAuthorizer([credential.record]),
    drafts: createDraftStore(db),
    search: createExpertiseSearch(index, provider),
  });
  return { gateway, credential: credential.credential };
}

test("authorized hybrid search uses the configured provider and excludes staged drafts", async (t) => {
  const { gateway, credential } = fixture(t, { model, async embedQuery() { return [1, 0]; } });
  const staged = await gateway.handle({
    credential, operation: "stage",
    body: bytes({ idempotencyKey: "00000000-0000-4000-8000-000000000001", candidate }),
  });
  assert.equal(staged.status, "staged");
  const result = await gateway.handle({ credential, operation: "search", body: bytes({ query: "SQLite" }) });
  assert.equal(result.status, "ok");
  assert.equal(result.mode, "hybrid");
  assert.deepEqual(result.results.map(({ id }) => id), ["safe"]);
  assert.equal(result.results[0].excerpt, approved.body);
  assert.equal(Object.hasOwn(result.results[0], "body"), false);
});

test("reports hybrid fallback and refuses semantic-only when the provider fails", async (t) => {
  const { gateway, credential } = fixture(t, {
    model,
    async embedQuery() { throw new Error("private diagnostic"); },
  });
  const hybrid = await gateway.handle({ credential, operation: "search", body: bytes({ query: "SQLite" }) });
  assert.equal(hybrid.status, "ok");
  assert.equal(hybrid.mode, "keyword");
  assert.ok(hybrid.notices.includes("keyword_fallback"));
  assert.ok(hybrid.notices.includes("semantic_provider_unavailable"));
  assert.deepEqual(await gateway.handle({
    credential, operation: "search", body: bytes({ query: "SQLite", mode: "semantic" }),
  }), { status: "semantic-unavailable" });
});

test("does not call the embedding provider for explicit keyword search", async (t) => {
  let calls = 0;
  const { gateway, credential } = fixture(t, { model, async embedQuery() { calls += 1; return [1, 0]; } });
  const result = await gateway.handle({
    credential, operation: "search", body: bytes({ query: "SQLite", mode: "keyword" }),
  });
  assert.equal(result.mode, "keyword");
  assert.equal(calls, 0);
});

test("bounds simultaneous embedding work and reports fallback while busy", async (t) => {
  let finish;
  let calls = 0;
  const { gateway, credential } = fixture(t, {
    model,
    embedQuery() {
      calls++;
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  const request = { credential, operation: "search", body: bytes({ query: "SQLite" }) };
  const first = gateway.handle(request);
  const second = await gateway.handle(request);
  assert.equal(second.mode, "keyword");
  assert.ok(second.notices.includes("semantic_provider_unavailable"));
  assert.equal(calls, 1);
  finish([1, 0]);
  assert.equal((await first).mode, "hybrid");
});

test("bounds multi-byte search responses and reports truncated results", async () => {
  const search = createExpertiseSearch({
    search() {
      return {
        requestedMode: "keyword", mode: "keyword", notices: [],
        semanticCoverage: { indexed: 0, total: 10 },
        results: Array.from({ length: 10 }, (_, id) => ({
          id: String(id), title: "🧪".repeat(300), body: "🧪".repeat(320),
          source: "🧪".repeat(300), score: 1,
        })),
      };
    },
  });
  const result = await search({ query: "x", limit: 10, mode: "keyword" });
  assert.ok(result.notices.includes("results_truncated"));
  assert.ok(Buffer.byteLength(JSON.stringify(result), "utf8") <= 18_000);
});

test("a foreign model with different dimensions reports semantic_model_mismatch", async (t) => {
  const { gateway, credential } = fixture(t, {
    model: { ...model, id: "other", dimensions: 3 },
    async embedQuery() { return [1, 0, 0]; },
  });
  const search = (mode) => gateway.handle({ credential, operation: "search", body: bytes({ query: "SQLite", mode }) });
  const hybrid = await search("hybrid");
  assert.equal(hybrid.mode, "keyword");
  assert.deepEqual(hybrid.notices, ["semantic_model_mismatch", "keyword_fallback"]);
  assert.deepEqual(hybrid.results.map(({ id }) => id), ["safe"]);
  assert.deepEqual(await search("semantic"), { status: "semantic-unavailable" });
});

test("code-heavy results keep the largest escaped prefix and fallback notices", async () => {
  const rows = Array.from({ length: 6 }, (_, id) => ({
    id: String(id), title: "<".repeat(300), body: "<".repeat(320), source: "<".repeat(300), score: 1,
  }));
  const search = createExpertiseSearch({
    search: () => ({
      requestedMode: "hybrid", mode: "keyword", notices: ["semantic_unavailable", "keyword_fallback"],
      semanticCoverage: { indexed: 0, total: 6 }, results: rows,
    }),
  });
  const response = await search({ query: "test", mode: "hybrid" });
  assert.deepEqual(response.results.map(({ id }) => id), ["0", "1", "2", "3"]);
  assert.deepEqual(response.notices, ["semantic_unavailable", "keyword_fallback", "results_truncated"]);
  assert.ok(Buffer.byteLength(JSON.stringify(response).replaceAll("<", "\\u003c")) <= 24_000);
  assert.equal(response.results[3].excerpt, "<".repeat(320));
});

test("truncation notice fits even when it displaces the last otherwise fitting hit", async () => {
  const rows = Array.from({ length: 5 }, (_, id) => ({
    id: String(id), title: "<".repeat(300), body: "<".repeat(320), source: "<".repeat(300), score: 1,
  }));
  const search = createExpertiseSearch({
    search: () => ({ requestedMode: "keyword", mode: "keyword", notices: [],
      semanticCoverage: { indexed: 0, total: 6 }, results: rows }),
  });
  const request = { query: "test", mode: "keyword" };
  const size = (value) => Buffer.byteLength(JSON.stringify(value).replaceAll("<", "\\u003c"));
  const last = rows[4];
  last.title = last.body = last.source = "x";
  const remaining = 24_000 - size(await search(request));
  last.body += "<".repeat(Math.floor(remaining / 6)) + "x".repeat(remaining % 6);
  const full = await search(request);
  assert.equal(size(full), 24_000);
  assert.deepEqual(full.notices, []);
  rows.push({ ...rows[0], id: "5" });
  const reduced = await search(request);
  assert.equal(reduced.results.length, 4);
  assert.deepEqual(reduced.notices, ["results_truncated"]);
  assert.ok(size(reduced) <= 24_000);
});

test("a stalled provider receives cancellation and recovers after acknowledgement", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  let cancelled = false;
  const { gateway, credential } = fixture(t, {
    model,
    embedQuery(query, { signal } = {}) {
      if (++calls > 1) return [1, 0];
      return new Promise((resolve, reject) => {
        signal?.addEventListener("abort", () => {
          cancelled = true;
          reject(new Error("private cancellation detail"));
        }, { once: true });
      });
    },
  });
  const search = (mode) => gateway.handle({ credential, operation: "search", body: bytes({ query: "SQLite", mode }) });
  const pending = search("hybrid");
  t.mock.timers.tick(10_000);
  assert.ok(cancelled);
  const result = await pending;
  assert.equal(result.mode, "keyword");
  assert.ok(result.notices.includes("semantic_provider_unavailable"));
  assert.equal(result.results[0].id, "safe");
  assert.ok(!JSON.stringify(result).includes("private cancellation detail"));
  assert.equal((await search("semantic")).mode, "semantic");
  assert.equal(calls, 2);
});

test("unconfirmed cancellation preserves keyword service and refuses semantic work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const { gateway, credential } = fixture(t, {
    model,
    embedQuery() { calls++; return new Promise(() => {}); },
  });
  const search = (mode) => gateway.handle({ credential, operation: "search", body: bytes({ query: "SQLite", mode }) });
  const pending = search("semantic");
  t.mock.timers.tick(10_000);
  t.mock.timers.tick(1_000);
  assert.deepEqual(await pending, { status: "semantic-unavailable" });
  assert.equal((await search("keyword")).results[0].id, "safe");
  assert.equal((await search("hybrid")).mode, "keyword");
  assert.deepEqual(await search("semantic"), { status: "semantic-unavailable" });
  assert.equal(calls, 1);
});
