import { createHash, randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";

import { acceptCandidates, MAX_FORM_B_BYTES } from "../extensions/expertise/candidate-contract.mjs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function parseRequest(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FORM_B_BYTES) return null;
  try {
    const request = JSON.parse(decoder.decode(bytes));
    if (!request || typeof request !== "object" || Array.isArray(request) ||
        Object.keys(request).sort().join(",") !== "candidate,idempotencyKey" ||
        typeof request.idempotencyKey !== "string" || !uuid.test(request.idempotencyKey)) {
      return null;
    }
    const { accepted } = acceptCandidates(JSON.stringify({ schemaVersion: 1, candidates: [request.candidate] }));
    if (accepted.length !== 1) return null;
    const candidate = accepted[0];
    if ([candidate.title, candidate.body].some((value) =>
      !value.trim() || value.includes("\0") || !value.isWellFormed()) ||
        (candidate.source !== undefined &&
          (candidate.source.includes("\0") || !candidate.source.isWellFormed()))) {
      return null;
    }
    return { key: request.idempotencyKey, candidate };
  } catch {
    return null;
  }
}

// The caller must independently authenticate the adapter and protect the database.
export function createDraftStore(db, {
  maxDrafts = 1000, maxDraftsPerAdapter = Math.ceil(maxDrafts / 2),
} = {}) {
  if (!Number.isSafeInteger(maxDrafts) || maxDrafts < 1 || maxDrafts > 100_000 ||
      !Number.isSafeInteger(maxDraftsPerAdapter) || maxDraftsPerAdapter < 1 ||
      maxDraftsPerAdapter > Math.max(1, maxDrafts - 1)) {
    throw new Error("Invalid draft capacity.");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS expertise_drafts (
      idempotency_key TEXT PRIMARY KEY NOT NULL,
      draft_id TEXT UNIQUE NOT NULL,
      request_sha256 TEXT NOT NULL,
      adapter_id TEXT NOT NULL,
      candidate_json TEXT NOT NULL,
      staged_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS expertise_drafts_adapter ON expertise_drafts(adapter_id);
  `);
  const previous = db.prepare(`
    SELECT draft_id, request_sha256, adapter_id FROM expertise_drafts WHERE idempotency_key = ?
  `);
  const count = db.prepare("SELECT COUNT(*) AS count FROM expertise_drafts");
  const adapterCount = db.prepare("SELECT COUNT(*) AS count FROM expertise_drafts WHERE adapter_id = ?");
  const insert = db.prepare(`
    INSERT INTO expertise_drafts
      (idempotency_key, draft_id, request_sha256, adapter_id, candidate_json, staged_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  return {
    stage(bytes, adapter) {
      if (!adapter || typeof adapter.id !== "string" || !uuid.test(adapter.id)) {
        return { status: "unauthorized" };
      }
      const request = parseRequest(bytes);
      if (!request) return { status: "invalid-request" };
      const requestHash = createHash("sha256").update(bytes).digest("hex");
      let began = false;
      try {
        db.exec("BEGIN IMMEDIATE");
        began = true;
        const prior = previous.get(request.key);
        if (prior) {
          db.exec("ROLLBACK");
          began = false;
          if (prior.request_sha256 !== requestHash || prior.adapter_id !== adapter.id) {
            return { status: "conflict" };
          }
          return { status: "staged", draftId: prior.draft_id };
        }
        if (count.get().count >= maxDrafts || adapterCount.get(adapter.id).count >= maxDraftsPerAdapter) {
          db.exec("ROLLBACK");
          began = false;
          return { status: "capacity-exceeded" };
        }
        const draftId = randomUUID();
        insert.run(request.key, draftId, requestHash, adapter.id,
          JSON.stringify(request.candidate), new Date().toISOString());
        db.exec("COMMIT");
        began = false;
        return { status: "staged", draftId };
      } catch {
        if (began) {
          try { db.exec("ROLLBACK"); } catch { /* SQLite may have rolled back already. */ }
        }
        return { status: "unavailable" };
      }
    },
  };
}
