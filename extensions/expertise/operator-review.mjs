// This module is for the protected operator executor. The intake tool does
// not import it or expose its connection to the agent.
import { createHash, randomUUID } from "node:crypto";

import { acceptCandidates } from "./candidate-contract.mjs";
import { openPendingDatabase } from "./pending-database.mjs";

const receiptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = (text) => createHash("sha256").update(text, "utf8").digest("hex");

// The field order and optional omissions match the pinned Pi approval.ts.
export function piCreateHash(candidate) {
  const { body, domain, entryType, severity, source, sourceVersion, tags, title } = candidate;
  return digest(JSON.stringify({ body, domain, entryType, severity, source, sourceVersion, tags, title }));
}

function reviewDigest(row) {
  return digest(JSON.stringify([
    "expertise-review-v1", row.receipt, row.idempotency_key, row.request_sha256,
    row.submitter, row.session_id, row.invocation_id, row.agent_id, row.queued_at, row.candidate_json,
  ]));
}

function checkedCandidate(stored) {
  const { accepted } = acceptCandidates(`{"schemaVersion":1,"candidates":[${stored}]}`);
  if (accepted.length !== 1 || JSON.stringify(accepted[0]) !== stored) {
    throw new Error("Invalid stored candidate.");
  }
  return accepted[0];
}

// reviewerUid comes from the trusted operator launcher. The submitter is
// derived independently from the C3 row's authenticated intake provenance.
export function openOperatorReview(directory, reviewerUid) {
  if (!Number.isSafeInteger(reviewerUid) || reviewerUid <= 0 || reviewerUid >= 2 ** 32 ||
      reviewerUid === process.geteuid()) {
    throw new Error("Operator identity is unavailable.");
  }
  const reviewer = `uid:${reviewerUid}`;
  const db = openPendingDatabase(directory, { create: false });
  let find;
  let list;
  let insert;
  try {
    find = db.prepare(`
      SELECT submissions.*
      FROM submissions
      WHERE receipt = ? AND state = 'pending'
        AND NOT EXISTS (SELECT 1 FROM review_decisions WHERE review_decisions.receipt = submissions.receipt)
    `);
    list = db.prepare(`
      SELECT receipt FROM submissions
      WHERE state = 'pending' AND submitter <> ?
        AND NOT EXISTS (SELECT 1 FROM review_decisions WHERE review_decisions.receipt = submissions.receipt)
      ORDER BY queued_at, receipt LIMIT 20
    `);
    insert = db.prepare(`
      INSERT INTO review_decisions
        (receipt, action, reviewer, reviewed_at, review_sha256, create_sha256, confirmation_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
  } catch {
    db.close();
    throw new Error("Operator review is unavailable.");
  }

  const previews = new WeakSet();
  return {
    pendingReceipts() {
      return list.all(reviewer).map(({ receipt }) => receipt);
    },
    preview(receipt) {
      if (typeof receipt !== "string" || !receiptPattern.test(receipt)) return null;
      const row = find.get(receipt);
      if (!row || row.submitter === reviewer) return null;
      const candidate = checkedCandidate(row.candidate_json);
      const preview = Object.freeze({
        receipt: row.receipt,
        idempotencyKey: row.idempotency_key,
        requestHash: row.request_sha256,
        submitter: row.submitter,
        sessionId: row.session_id,
        invocationId: row.invocation_id,
        agentId: row.agent_id,
        queuedAt: row.queued_at,
        state: row.state,
        candidate,
        recordHash: reviewDigest(row),
        createHash: piCreateHash(candidate),
      });
      previews.add(preview);
      return preview;
    },
    decide(preview, action) {
      // The interactive executor calls this exactly once after confirmation.
      if (!previews.delete(preview) || !["approved", "rejected"].includes(action)) {
        return "fresh-review-required";
      }
      const confirmationId = randomUUID();
      let began = false;
      try {
        db.exec("BEGIN IMMEDIATE");
        began = true;
        const row = find.get(preview.receipt);
        if (!row || row.submitter === reviewer || reviewDigest(row) !== preview.recordHash) {
          db.exec("ROLLBACK");
          return "fresh-review-required";
        }
        insert.run(preview.receipt, action, reviewer, new Date().toISOString(),
          preview.recordHash, preview.createHash, confirmationId);
        db.exec("COMMIT");
        return action;
      } catch {
        if (began) {
          try { db.exec("ROLLBACK"); } catch { /* SQLite may have rolled back already. */ }
        }
        return "fresh-review-required";
      }
    },
    close() {
      db.close();
    },
  };
}
