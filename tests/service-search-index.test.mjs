import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createSearchIndex } from "../service/search-index.mjs";

const model = { id: "synthetic/model-v1", dimensions: 2, tokenizer: "tokenizer-v1", pipeline: "pipeline-v1" };
const context = { modelId: model.id, tokenizer: model.tokenizer, pipeline: model.pipeline };
const record = (id, title, body, vector) => ({
  collection: "expertise",
  state: "approved",
  id,
  title,
  body,
  source: "synthetic fixture",
  ...(vector === undefined ? {} : { vector }),
});
const ids = (result) => result.results.map(({ id }) => id);
const fixture = () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA trusted_schema = OFF");
  return { db, index: createSearchIndex(db) };
};

test("keyword searches use literal terms, return no match and deterministic ties", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([
      record("b", "SQLite backup", "Store copies"),
      record("a", "SQLite backup", "Store copies"),
    ], null);
    assert.deepEqual(ids(index.search({ query: "absent", mode: "keyword" })), []);
    assert.deepEqual(ids(index.search({ query: "SQLite", mode: "keyword" })), ["a", "b"]);
    assert.deepEqual(ids(index.search({ query: '"SQLite" OR (NOT nonexistent)', mode: "keyword" })), ["a", "b"]);
    assert.deepEqual(ids(index.search({ query: '***', mode: "keyword" })), []);
    const distinct = Array.from({ length: 996 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(" ");
    assert.deepEqual(ids(index.search({ query: distinct + " SQLite", mode: "keyword" })), ["a", "b"]);
    assert.equal(index.search({ query: "SQLite", mode: "keyword", limit: 1 }).results.length, 1);
  } finally { db.close(); }
});

test("semantic cosine matches paraphrase vectors and hybrid fuses rankings", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([
      record("a", "database backup", "preserve a copy", [0.8, 0.6]),
      record("b", "database backup", "preserve a copy", [0, 1]),
      record("c", "snapshot", "protect records", [1, 0]),
      record("d", "database backup", "keyword only"),
    ], model);
    const request = { query: "database", queryVector: [1, 0], ...context };
    const semantic = index.search({ ...request, mode: "semantic" });
    assert.deepEqual(ids(semantic), ["c", "a", "b"]);
    assert.deepEqual(semantic.semanticCoverage, { indexed: 3, total: 4 });
    assert.deepEqual(semantic.notices, ["partial_semantic_coverage"]);
    assert.equal(semantic.results[0].score, 1);
    const hybrid = index.search(request);
    assert.equal(hybrid.mode, "hybrid");
    assert.deepEqual(ids(hybrid), ["a", "b", "c", "d"]);
    assert.deepEqual(hybrid.notices, ["partial_semantic_coverage"]);
    assert.deepEqual(index.search(request), hybrid);
    assert.equal(hybrid.results[0].score, 2 / 62);
  } finally { db.close(); }
});

test("semantic search scores the best chunk instead of only the document prefix", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([
      { ...record("a", "long entry", "early and late sections"), vectors: [[0, 1], [1, 0]] },
      record("b", "other entry", "another section", [0.8, 0.6]),
    ], model);
    const result = index.search({ query: "late", mode: "semantic", queryVector: [1, 0], ...context });
    assert.deepEqual(ids(result), ["a", "b"]);
    assert.equal(result.results[0].score, 1);
    index.replaceGeneration([record("b", "other entry", "another section", [0.8, 0.6])], model);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM expertise_search_chunks").get().count, 0);
  } finally { db.close(); }
});

test("reads complete approved bodies in stable Unicode-safe pages", () => {
  const { db, index } = fixture();
  try {
    const body = "🧪".repeat(1024) + "tail marker";
    index.replaceGeneration([{ ...record("long", "approved", body), metadata: { domain: "before" } }], null);
    const first = index.readApproved({ id: "long" });
    assert.equal(first.nextOffset, 1024);
    const second = index.readApproved({ id: "long", offset: first.nextOffset, contentHash: first.contentHash });
    assert.equal(first.contentPart + second.contentPart, body);
    assert.equal(second.nextOffset, null);
    assert.throws(() => index.readApproved({ id: "long", offset: 1024 }), /invalid read/);
    index.replaceGeneration([{ ...record("long", "approved", body), metadata: { domain: "after" } }], null);
    assert.deepEqual(index.readApproved({ id: "long", offset: 1024, contentHash: first.contentHash }),
      { status: "content-changed" });
    assert.deepEqual(index.readApproved({ id: "missing" }), { status: "not-found" });
  } finally { db.close(); }
});

test("hybrid fallback is explicit; semantic-only availability fails clearly", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([record("a", "backup", "copy", [1, 0])], model);
    for (const [extra, reason] of [
      [{}, "semantic_context_missing"],
      [{ queryVector: [1, 0, 0], ...context, modelId: "other-model" }, "semantic_model_mismatch"],
      [{ queryVector: [1], ...context, tokenizer: "other" }, "semantic_model_mismatch"],
      [{ queryVector: [1], ...context, pipeline: "other" }, "semantic_model_mismatch"],
      [{ queryVector: [1, 0], ...context, modelId: "other-model" }, "semantic_model_mismatch"],
      [{ queryVector: [1, 0], ...context, tokenizer: "other-tokenizer" }, "semantic_model_mismatch"],
      [{ queryVector: [1, 0], ...context, pipeline: "other-pipeline" }, "semantic_model_mismatch"],
    ]) {
      const request = { query: "backup", ...extra };
      const fallback = index.search(request);
      assert.equal(fallback.requestedMode, "hybrid");
      assert.equal(fallback.mode, "keyword");
      assert.deepEqual(fallback.notices, [reason, "keyword_fallback"]);
      assert.deepEqual(ids(fallback), ["a"]);
      assert.throws(() => index.search({ ...request, mode: "semantic" }), new RegExp(reason));
    }
    index.replaceGeneration([record("b", "backup", "copy")], model);
    const unavailable = index.search({ query: "backup", ...context, queryVector: [1, 0] });
    assert.deepEqual(unavailable.notices, ["semantic_unavailable", "keyword_fallback"]);
    assert.throws(() => index.search({ query: "backup", mode: "semantic" }), /semantic_unavailable/);
    index.replaceGeneration([record("c", "backup", "copy")], null);
    assert.equal(index.search({ query: "backup" }).mode, "keyword");
  } finally { db.close(); }
});

test("rejects malformed or unbounded queries and non-search request fields", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([record("a", "backup", "copy", [1, 0])], model);
    for (const request of [
      null, [], {}, { query: "" }, { query: "\0" }, { query: "\ud800" },
      { query: "a".repeat(2001) }, { query: "a\u0000" },
      { query: "backup", limit: 0 }, { query: "backup", limit: 51 },
      { query: "backup", mode: "other" }, { query: "backup", path: "." },
      { query: "backup", sql: "SELECT 1" }, { query: "backup", modelId: 5 },
      { query: "backup", ...context, queryVector: [1] },
      { query: "backup", ...context, mode: "semantic", queryVector: [1] },
      { query: "backup", ...context, modelId: "other", queryVector: [NaN] },
      { query: "backup", queryVector: [1] }, { query: "backup", queryVector: [NaN, 1] },
      { query: "backup", queryVector: [0, 0] }, { query: "backup", queryVector: [Infinity, 1] },
    ]) assert.throws(() => index.search(request), undefined, JSON.stringify(request));
  } finally { db.close(); }
});

test("rejects non-approved records, bad vectors and model mismatches without leakage", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([record("safe", "public", "approved", [1, 0])], model);
    const forbidden = [
      { ...record("pending", "secret", "private", [1, 0]), state: "pending" },
      { ...record("rejected", "secret", "private", [1, 0]), state: "rejected" },
      { ...record("other", "secret", "private", [1, 0]), collection: "workspace" },
    ];
    for (const item of forbidden) assert.throws(() => index.replaceGeneration([item], model));
    for (const bad of [[1], [1, NaN], [1, Infinity], [1e100, 1], [0, 0], null, "1,0"]) {
      assert.throws(() => index.replaceGeneration([{ ...record("bad", "secret", "private"), vector: bad }], model));
    }
    assert.throws(() => index.replaceGeneration([{ ...record("bad", "title", "body"), vectors: [] }], model));
    assert.throws(() => index.replaceGeneration([{ ...record("bad", "title", "body", [1, 0]), vectors: [[1, 0]] }], model));
    assert.throws(() => index.replaceGeneration([record("bad", "secret", "private", [1, 0])], null));
    assert.throws(() => index.replaceGeneration([{ ...record("bad", "secret", "private", [1, 0]), modelId: "different" }], model));
    assert.throws(() => index.replaceGeneration([record("x", "title", "body"), record("x", "title", "body")], model));
    assert.throws(() => index.replaceGeneration([], { ...model, dimensions: 0 }));
    assert.throws(() => index.replaceGeneration([], { ...model, dimensions: 4097 }));
    assert.throws(() => index.replaceGeneration([], { id: model.id, dimensions: 2 }));
    assert.deepEqual(ids(index.search({ query: "secret", mode: "keyword" })), []);
    assert.deepEqual(ids(index.search({ query: "public", mode: "semantic", ...context, queryVector: [1, 0] })), ["safe"]);
    assert.equal(db.prepare("SELECT count(*) AS n FROM expertise_search_docs").get().n, 1);
    index.replaceGeneration([{ ...record("safe", "public", "approved", new Float32Array([1, 0])), privateMetadata: "hidden" }], model);
    const [result] = index.search({ query: "public", mode: "keyword" }).results;
    assert.deepEqual(Object.keys(result).sort(), ["body", "id", "score", "source", "title"]);
    assert.equal(result.source, "synthetic fixture");
  } finally { db.close(); }
});

test("replacement is atomic on database errors, and removes all stale generations", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([record("old", "oldword", "old text", [1, 0])], model);
    db.exec(`CREATE TRIGGER test_fail BEFORE INSERT ON expertise_search_docs
      WHEN NEW.id = 'explode' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`);
    assert.throws(() => index.replaceGeneration([
      record("new", "newword", "new text", [0, 1]),
      record("explode", "failure", "failure", [0, 1]),
    ], { ...model, id: "model-v2" }), /synthetic failure/);
    assert.deepEqual(ids(index.search({ query: "oldword", mode: "keyword" })), ["old"]);
    assert.deepEqual(ids(index.search({ query: "newword", mode: "keyword" })), []);
    assert.deepEqual(ids(index.search({ query: "oldword", mode: "semantic", queryVector: [1, 0], ...context })), ["old"]);
    db.exec("DROP TRIGGER test_fail");
    index.replaceGeneration([record("new", "newword", "new text", [0, 1])], { ...model, id: "model-v2" });
    assert.deepEqual(ids(index.search({ query: "oldword", mode: "keyword" })), []);
    assert.deepEqual(ids(index.search({ query: "newword", mode: "semantic", queryVector: [0, 1], ...context, modelId: "model-v2" })), ["new"]);
    assert.throws(() => index.search({ query: "oldword", mode: "semantic", queryVector: [1, 0], ...context }), /semantic_model_mismatch/);
    index.replaceGeneration([], null);
    assert.deepEqual(ids(index.search({ query: "newword", mode: "keyword" })), []);
  } finally { db.close(); }
});

test("nested use preserves the caller's transaction", () => {
  const { db, index } = fixture();
  try {
    index.replaceGeneration([record("old", "oldword", "old")], null);
    db.exec("BEGIN");
    index.replaceGeneration([record("new", "newword", "new")], null);
    assert.deepEqual(ids(index.search({ query: "newword", mode: "keyword" })), ["new"]);
    db.exec("ROLLBACK");
    assert.deepEqual(ids(index.search({ query: "oldword", mode: "keyword" })), ["old"]);
    assert.deepEqual(ids(index.search({ query: "newword", mode: "keyword" })), []);
  } finally { db.close(); }
});

test("indexes all approved records beyond the initial pilot scale", () => {
  const { db, index } = fixture();
  try {
    const records = Array.from({ length: 10_001 }, (_, i) =>
      record(`entry-${i}`, i === 10_000 ? "lastrecordmarker" : `entry ${i}`, "approved text"));
    index.replaceGeneration(records, null);
    assert.deepEqual(ids(index.search({ query: "lastrecordmarker", mode: "keyword" })), ["entry-10000"]);
  } finally { db.close(); }
});

test("all indexed IDs are readable and rejected replacements preserve the generation", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  const id = "é".repeat(256);
  const entry = { ...record(id, "backup", "copy", [1, 0]), metadata: { domain: "SQLite" } };
  index.replaceGeneration([entry], model);
  const request = { query: "backup", ...context, queryVector: [1, 0] };
  const before = index.search(request);
  assert.deepEqual(ids(before), [id]);
  const metadata = index.readApproved({ id, component: "metadata" });
  assert.equal(metadata.status, "ok");
  assert.deepEqual(JSON.parse(metadata.contentPart), entry.metadata);
  for (const invalid of ["backup\nv1", "a\u0085b", "\ud800", "", " ", "x".repeat(257)]) {
    assert.throws(() => index.replaceGeneration([{ ...entry, id: invalid }], model), TypeError);
    assert.throws(() => index.readApproved({ id: invalid }), TypeError);
    assert.deepEqual(index.search(request), before);
    assert.deepEqual(index.readApproved({ id, component: "metadata" }), metadata);
  }
});

test("sparse chunks cannot replace a searchable generation", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  const entry = { ...record("safe", "backup", "copy"), vectors: [[0, 1], [1, 0], [0, 1]] };
  index.replaceGeneration([entry], model);
  const request = { query: "backup", ...context, mode: "semantic", queryVector: [1, 0] };
  const before = index.search(request);
  assert.equal(before.results[0].score, 1);
  for (const slot of [0, 1, 2]) {
    const vectors = [...entry.vectors];
    delete vectors[slot];
    assert.throws(() => index.replaceGeneration([{ ...entry, id: "bad", vectors }], model), TypeError);
    assert.deepEqual(index.search(request), before);
    assert.equal(index.readApproved({ id: "safe" }).contentPart, "copy");
  }
});

// A temporary view counts body reads without depending on the query plan.
function observeBodies(db, observe) {
  db.function("observe_body", { directOnly: false }, (body) => {
    observe();
    return body;
  });
  db.exec(`CREATE TEMP VIEW expertise_search_docs AS
    SELECT id, title, observe_body(body) AS body, source, vector FROM main.expertise_search_docs`);
}

test("only winners load text, including a hybrid winner below both first places", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  index.replaceGeneration([
    record("a", "common", "same"),
    record("b", "common", "same", [1, 1]),
    record("c", "other", "same", [1, 0]),
    record("d", "common", "same", [0, 1]),
  ], model);
  let reads = 0;
  observeBodies(db, () => reads++);
  for (const [mode, winner] of [["keyword", "a"], ["semantic", "c"], ["hybrid", "b"]]) {
    reads = 0;
    const result = index.search({ ...context, query: "common", queryVector: [1, 0], mode, limit: 1 });
    assert.deepEqual(ids(result), [winner]);
    assert.equal(result.results[0].body, "same");
    assert.equal(reads, 1, mode);
    if (mode === "hybrid") assert.equal(result.results[0].score, 2 / 62);
  }
});

test("winning text comes from the ranking snapshot during concurrent replacement", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "expertise-generation-"));
  const file = join(dir, "index.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  const writer = new DatabaseSync(file);
  t.after(() => {
    writer.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const index = createSearchIndex(db);
  const other = createSearchIndex(writer);
  index.replaceGeneration([record("a", "common", "old"), record("b", "common", "old")], null);
  let replaced = false;
  observeBodies(db, () => {
    if (replaced) return;
    other.replaceGeneration([record("b", "common", "new")], null);
    replaced = true;
  });
  const request = { query: "common", mode: "keyword" };
  assert.deepEqual(index.search(request).results.map((row) => row.body), ["old", "old"]);
  assert.ok(replaced);
  assert.deepEqual(index.search(request).results.map((row) => row.body), ["new"]);
});

test("semantic ranking rejects orphan chunks and corrupt nonwinning vectors", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  index.replaceGeneration([record("a", "common", "first", [1, 0]), record("b", "common", "last", [0, 1])], model);
  const search = () => index.search({ ...context, query: "common", queryVector: [1, 0], mode: "semantic", limit: 1 });
  db.exec("INSERT INTO expertise_search_chunks VALUES ('missing', 1, zeroblob(8))");
  assert.throws(search, /orphan index vector/);
  db.exec("DELETE FROM expertise_search_chunks; UPDATE expertise_search_docs SET vector = zeroblob(1) WHERE id = 'b'");
  assert.throws(search, /corrupt index vector/);
});

test("automatic rollback preserves the SQLite cause and the previous generation", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  index.replaceGeneration([record("kept", "cedarvalve", "body")], null);
  db.exec(`CREATE TRIGGER fail_insert BEFORE INSERT ON expertise_search_docs
    BEGIN SELECT RAISE(ROLLBACK, 'synthetic insert failure'); END`);
  assert.throws(() => index.replaceGeneration([record("lost", "other", "body")], null),
    /synthetic insert failure/);
  assert.deepEqual(ids(index.search({ query: "cedarvalve", mode: "keyword" })), ["kept"]);
});

test("keyword query preserves private-use characters indexed by unicode61", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  index.replaceGeneration([record("private", "\uE000", "body")], null);
  assert.deepEqual(ids(index.search({ query: "\uE000", mode: "keyword" })), ["private"]);
});

test("underscores and spaces separate literal OR terms equally", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  index.replaceGeneration([record("sqlite", "SQLite snapshots", "body")], null);
  const search = (query) => ids(index.search({ query, mode: "keyword" }));
  assert.deepEqual(search("SQLite backup"), ["sqlite"]);
  assert.deepEqual(search("SQLite_backup"), search("SQLite backup"));
});

test("keyword terms split at separator marks but retain unicode61 combining diacritics", (t) => {
  const { db, index } = fixture();
  t.after(() => db.close());
  index.replaceGeneration([
    record("first", "foo", "body"),
    record("joined", "foobar", "body"),
  ], null);
  const search = (query) => ids(index.search({ query, mode: "keyword" }));
  assert.deepEqual(search("foo\u0903bar_baz"), ["first"]);
  assert.deepEqual(search("foo\u20ddbar"), ["first"]);
  assert.deepEqual(search("foo\u0305bar"), ["first"]);
  assert.deepEqual(search("foo\u0301bar"), ["joined"]);
});
