import { createHash } from "node:crypto";

// FTS5 unicode61 treats marks as separators except for the combining
// diacritics recognized by sqlite3Fts5UnicodeIsdiacritic (U+0300–U+0331).
const keywordTerm = /[\p{L}\p{N}\p{Co}\u0300-\u0304\u0306-\u030c\u030f\u0311\u031b\u0323-\u0328\u032d\u032e\u0330\u0331]+/gu;

const MAX_DIMENSIONS = 4096;
const MAX_RECORD_TEXT = 512 * 1024;

function object(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
}

function text(value, name, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max ||
      value.includes("\0") || !value.isWellFormed()) {
    throw new TypeError(`invalid ${name}`);
  }
  return value;
}

function recordId(value) {
  text(value, "id", 256);
  if (/[\p{Cc}\p{Cs}]/u.test(value)) throw new TypeError("invalid id");
  return value;
}

function identity(value) {
  text(value, "model id", 256);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value)) {
    throw new TypeError("invalid model id");
  }
  return value;
}

function vector(value, dimensions) {
  if (!(Array.isArray(value) || value instanceof Float32Array) ||
      value.length === 0 || value.length > MAX_DIMENSIONS ||
      (dimensions !== undefined && value.length !== dimensions)) {
    throw new TypeError("invalid vector dimensions or type");
  }
  const result = new Float32Array(value.length);
  let norm = 0;
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== "number" || !Number.isFinite(value[i])) {
      throw new TypeError("vector must contain finite numbers");
    }
    result[i] = value[i];
    if (!Number.isFinite(result[i])) throw new TypeError("vector exceeds float32 range");
    norm += result[i] * result[i];
  }
  if (norm === 0 || !Number.isFinite(norm)) throw new TypeError("vector must have nonzero norm");
  return result;
}

function encodeVector(value) {
  const bytes = Buffer.alloc(value.length * 4);
  for (let i = 0; i < value.length; i++) bytes.writeFloatLE(value[i], i * 4);
  return bytes;
}

function cosine(query, bytes) {
  const blob = Buffer.from(bytes);
  if (blob.length !== query.length * 4) throw new Error("corrupt index vector");
  let dot = 0;
  let queryNorm = 0;
  let docNorm = 0;
  for (let i = 0; i < query.length; i++) {
    const component = blob.readFloatLE(i * 4);
    if (!Number.isFinite(component)) throw new Error("corrupt index vector");
    dot += query[i] * component;
    queryNorm += query[i] * query[i];
    docNorm += component * component;
  }
  if (!docNorm) throw new Error("corrupt index vector");
  return dot / Math.sqrt(queryNorm * docNorm);
}

function compareId(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function transaction(db, fn) {
  db.exec("SAVEPOINT expertise_search_update");
  try {
    const result = fn();
    db.exec("RELEASE expertise_search_update");
    return result;
  } catch (error) {
    // SQLite can roll back the whole transaction, removing the savepoint.
    if (db.isTransaction) {
      try {
        db.exec("ROLLBACK TO expertise_search_update; RELEASE expertise_search_update");
      } catch {
        // Preserve the original failure if cleanup also fails.
      }
    }
    throw error;
  }
}

/**
 * An isolated index over an existing DatabaseSync. Caller owns the database.
 * replaceGeneration(records, model) takes model = null or
 * {id, dimensions, tokenizer, pipeline};
 * a record may contain one vector or multiple chunk vectors. An optional
 * record.modelId must equal the generation model when present.
 * search returns {requestedMode, mode, notices, semanticCoverage, results}.
 * notices contains stable codes; results contain {id,title,body,source,score}.
 * Scores are BM25-derived, cosine, or RRF (k=60), respectively. A missing or
 * mismatched semantic context falls back only in hybrid mode; malformed inputs
 * always throw. Partial semantic coverage is reported, not silently hidden.
 * Notice codes: semantic_unavailable, semantic_context_missing,
 * semantic_model_mismatch, keyword_fallback, partial_semantic_coverage.
 * Limits: 4,096 dimensions, 2,000 query code points and 50 results. Term
 * matching uses literal FTS terms joined with OR.
 */
export function createSearchIndex(db) {
  transaction(db, () => db.exec(`
    CREATE TABLE IF NOT EXISTS expertise_search_meta (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      model_id TEXT,
      dimensions INTEGER,
      tokenizer TEXT,
      pipeline TEXT
    );
    CREATE TABLE IF NOT EXISTS expertise_search_docs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      source TEXT NOT NULL,
      vector BLOB
    );
    CREATE TABLE IF NOT EXISTS expertise_search_chunks (
      entry_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      vector BLOB NOT NULL,
      PRIMARY KEY(entry_id, chunk_index)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS expertise_search_metadata (
      entry_id TEXT PRIMARY KEY NOT NULL,
      metadata_json TEXT NOT NULL
    ) STRICT;
    CREATE VIRTUAL TABLE IF NOT EXISTS expertise_search_fts USING fts5(id UNINDEXED, title, body);
  `));

  function replaceGeneration(records, model) {
    if (!Array.isArray(records)) throw new TypeError("invalid records");
    let modelId = null;
    let dimensions = null;
    let tokenizer = null;
    let pipeline = null;
    if (model !== null) {
      object(model, "model");
      if (Object.keys(model).some((key) => !["id", "dimensions", "tokenizer", "pipeline"].includes(key))) {
        throw new TypeError("unknown model field");
      }
      modelId = identity(model.id);
      tokenizer = identity(model.tokenizer);
      pipeline = identity(model.pipeline);
      dimensions = model.dimensions;
      if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > MAX_DIMENSIONS) {
        throw new TypeError("invalid model dimensions");
      }
    }
    const ids = new Set();
    const prepared = records.map((record) => {
      object(record, "record");
      if (record.collection !== "expertise" || record.state !== "approved") {
        throw new TypeError("only approved expertise records may be indexed");
      }
      const id = recordId(record.id);
      if (ids.has(id)) throw new TypeError("duplicate record id");
      ids.add(id);
      const title = text(record.title, "title", MAX_RECORD_TEXT);
      const body = text(record.body, "body", MAX_RECORD_TEXT);
      const source = text(record.source, "source", MAX_RECORD_TEXT);
      let metadata = "{}";
      if (Object.hasOwn(record, "metadata")) {
        object(record.metadata, "metadata");
        try { metadata = JSON.stringify(record.metadata); } catch { throw new TypeError("invalid metadata"); }
        if (typeof metadata !== "string" || Buffer.byteLength(metadata, "utf8") > 512 * 1024) {
          throw new TypeError("invalid metadata");
        }
      }
      const hasVector = Object.hasOwn(record, "vector");
      const hasVectors = Object.hasOwn(record, "vectors");
      if (hasVector && hasVectors) throw new TypeError("ambiguous record vectors");
      if (hasVectors && (!Array.isArray(record.vectors) || record.vectors.length === 0)) {
        throw new TypeError("invalid record vectors");
      }
      const embedded = hasVector || hasVectors;
      if (Object.hasOwn(record, "modelId") &&
          (!embedded || modelId === null || record.modelId !== modelId)) {
        throw new TypeError("record model mismatch");
      }
      if (embedded && modelId === null) throw new TypeError("vector requires a model");
      const vectors = hasVector ? [record.vector] : hasVectors ? record.vectors : [];
      const encoded = Array.from(vectors, (item) => encodeVector(vector(item, dimensions)));
      return { id, title, body, source, metadata, vectors: encoded };
    });

    transaction(db, () => {
      db.exec("DELETE FROM expertise_search_fts; DELETE FROM expertise_search_chunks; DELETE FROM expertise_search_metadata; DELETE FROM expertise_search_docs; DELETE FROM expertise_search_meta");
      db.prepare("INSERT INTO expertise_search_meta VALUES (1, ?, ?, ?, ?)").run(modelId, dimensions, tokenizer, pipeline);
      const insert = db.prepare("INSERT INTO expertise_search_docs VALUES (?, ?, ?, ?, ?)");
      const insertFts = db.prepare("INSERT INTO expertise_search_fts (id, title, body) VALUES (?, ?, ?)");
      const insertChunk = db.prepare("INSERT INTO expertise_search_chunks VALUES (?, ?, ?)");
      const insertMetadata = db.prepare("INSERT INTO expertise_search_metadata VALUES (?, ?)");
      for (const record of prepared) {
        insert.run(record.id, record.title, record.body, record.source, record.vectors[0] ?? null);
        for (let i = 1; i < record.vectors.length; i++) insertChunk.run(record.id, i, record.vectors[i]);
        insertMetadata.run(record.id, record.metadata);
        insertFts.run(record.id, record.title, `${record.body}\n${record.metadata}`);
      }
    });
  }

  function searchGeneration(request) {
    object(request, "request");
    if (Object.keys(request).some((key) =>
      !["query", "limit", "mode", "queryVector", "modelId", "tokenizer", "pipeline"].includes(key))) {
      throw new TypeError("unknown search field");
    }
    const query = text(request.query, "query", 4000);
    if ([...query].length > 2000 || /[\p{Cc}\p{Cs}]/u.test(query)) {
      throw new TypeError("invalid query");
    }
    const terms = query.match(keywordTerm) ?? [];
    const match = terms.map((term) => `"${term.replaceAll('"', '""')}"`).join(" OR ");
    const limit = request.limit === undefined ? 10 : request.limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new TypeError("invalid limit");
    const requestedMode = request.mode === undefined ? "hybrid" : request.mode;
    if (!["keyword", "semantic", "hybrid"].includes(requestedMode)) throw new TypeError("invalid mode");

    const meta = db.prepare("SELECT model_id, dimensions, tokenizer, pipeline FROM expertise_search_meta WHERE singleton = 1").get();
    const coverage = db.prepare("SELECT count(*) AS total, count(vector) AS indexed FROM expertise_search_docs").get();
    const semanticCoverage = { indexed: coverage.indexed, total: coverage.total };
    const notices = [];
    let mode = requestedMode;
    let queryVector;
    if (Object.hasOwn(request, "modelId")) identity(request.modelId);
    if (Object.hasOwn(request, "tokenizer")) identity(request.tokenizer);
    if (Object.hasOwn(request, "pipeline")) identity(request.pipeline);
    const hasContext = Boolean(request.modelId && request.tokenizer && request.pipeline);
    const modelMismatch = hasContext && (request.modelId !== meta?.model_id ||
      request.tokenizer !== meta?.tokenizer || request.pipeline !== meta?.pipeline);
    if (Object.hasOwn(request, "queryVector")) {
      // A foreign model has its own dimensions. Still validate the vector itself.
      const dimensions = modelMismatch && requestedMode !== "keyword" ? undefined : (meta?.dimensions ?? undefined);
      queryVector = vector(request.queryVector, dimensions);
    }
    if (requestedMode !== "keyword") {
      let reason;
      if (!meta?.model_id || !coverage.indexed) reason = "semantic_unavailable";
      else if (!queryVector || !hasContext) reason = "semantic_context_missing";
      else if (modelMismatch) reason = "semantic_model_mismatch";
      if (reason) {
        if (requestedMode === "semantic") throw new Error(reason);
        mode = "keyword";
        notices.push(reason, "keyword_fallback");
      } else if (coverage.indexed < coverage.total) {
        notices.push("partial_semantic_coverage");
      }
    }

    let keywords = [];
    let semantics = [];
    if (mode !== "semantic" && match) {
      keywords = db.prepare(`
        SELECT d.id, -bm25(expertise_search_fts) AS score
        FROM expertise_search_fts JOIN expertise_search_docs d ON d.id = expertise_search_fts.id
        WHERE expertise_search_fts MATCH ?
      `).all(match);
      keywords.sort((a, b) => b.score - a.score || compareId(a, b));
    }
    if (mode !== "keyword") {
      const byId = new Map();
      const vectors = db.prepare("SELECT id, vector FROM expertise_search_docs WHERE vector IS NOT NULL");
      for (const { id, vector } of vectors.iterate()) {
        byId.set(id, { id, score: cosine(queryVector, vector) });
      }
      for (const chunk of db.prepare("SELECT entry_id, vector FROM expertise_search_chunks").iterate()) {
        const record = byId.get(chunk.entry_id);
        if (!record) throw new Error("orphan index vector");
        record.score = Math.max(record.score, cosine(queryVector, chunk.vector));
      }
      semantics = [...byId.values()].sort((a, b) => b.score - a.score || compareId(a, b));
    }
    let results;
    if (mode === "keyword") {
      results = keywords;
    } else if (mode === "semantic") {
      results = semantics;
    } else {
      const fused = new Map();
      for (const list of [keywords, semantics]) {
        list.forEach((record, index) => {
          let entry = fused.get(record.id);
          if (!entry) {
            entry = { id: record.id, score: 0 };
            fused.set(record.id, entry);
          }
          entry.score += 1 / (60 + index + 1);
        });
      }
      results = [...fused.values()].sort((a, b) => b.score - a.score || compareId(a, b));
    }
    // Keep both rankings complete for fusion. Fetch text only for final winners
    // in rank order, before releasing the read snapshot.
    const fetch = db.prepare("SELECT title, body, source FROM expertise_search_docs WHERE id = ?");
    const winners = results.slice(0, limit).map(({ id, score }) => {
      const row = fetch.get(id);
      if (!row) throw new Error("missing ranked record");
      return { id, ...row, score };
    });
    return { requestedMode, mode, notices, semanticCoverage, results: winners };
  }

  // Keep metadata, FTS matches, and vectors on one SQLite read snapshot even
  // if another connection replaces the generation during a search.
  function search(request) {
    return transaction(db, () => searchGeneration(request));
  }

  function readApproved({ id, component = "body", offset = 0, contentHash } = {}) {
    recordId(id);
    if (!["body", "metadata"].includes(component) ||
        !Number.isSafeInteger(offset) || offset < 0 ||
        offset > 512 * 1024 || (contentHash !== undefined &&
          (typeof contentHash !== "string" || !/^[0-9a-f]{64}$/.test(contentHash))) ||
        (offset > 0 && contentHash === undefined)) {
      throw new TypeError("invalid read request");
    }
    const row = db.prepare(`
      SELECT d.id, d.title, d.body, d.source, COALESCE(m.metadata_json, '{}') AS metadata
      FROM expertise_search_docs d LEFT JOIN expertise_search_metadata m ON m.entry_id = d.id
      WHERE d.id = ?
    `).get(id);
    if (!row) return { status: "not-found" };
    const digest = createHash("sha256")
      .update(JSON.stringify([row.id, row.title, row.body, row.source, row.metadata]), "utf8").digest("hex");
    if (contentHash !== undefined && contentHash !== digest) return { status: "content-changed" };
    const content = Array.from(component === "body" ? row.body : row.metadata);
    if (offset > content.length) throw new TypeError("invalid read offset");
    const next = Math.min(offset + 1024, content.length);
    return {
      status: "ok", id: row.id, title: Array.from(row.title).slice(0, 300).join(""),
      source: Array.from(row.source).slice(0, 300).join(""),
      component, contentPart: content.slice(offset, next).join(""), offset,
      nextOffset: next < content.length ? next : null, contentHash: digest,
    };
  }

  return { replaceGeneration, search, readApproved };
}
