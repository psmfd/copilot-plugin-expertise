import { createHash, randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";

import { acceptCandidates, MAX_FORM_B_BYTES } from "./candidate-contract.mjs";
import { openPendingDatabase } from "./pending-database.mjs";

const idempotencyKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const runtimeIdPattern = /^[A-Za-z0-9_.:-]{1,128}$/;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function validatedRequest(bytes) {
  let request;
  try {
    request = JSON.parse(decoder.decode(bytes));
  } catch {
    return null;
  }

  if (request === null || typeof request !== "object" || Array.isArray(request) ||
      Object.keys(request).length !== 2 || !Object.hasOwn(request, "idempotencyKey") ||
      !Object.hasOwn(request, "candidate") || typeof request.idempotencyKey !== "string" ||
      !idempotencyKeyPattern.test(request.idempotencyKey)) {
    return null;
  }

  const { accepted } = acceptCandidates(JSON.stringify({ schemaVersion: 1, candidates: [request.candidate] }));
  if (accepted.length !== 1) return null;
  return { key: request.idempotencyKey, candidate: accepted[0] };
}

function validRuntimeIdentity(origin) {
  return origin && Number.isInteger(origin.uid) && origin.uid >= 0 && origin.uid < 2 ** 32 &&
    [origin.sessionId, origin.invocationId, origin.agentId].every((value) =>
      typeof value === "string" && runtimeIdPattern.test(value)
    );
}

// Call from a trusted worker with a pre-provisioned private directory. C4
// supplies authenticated caller provenance through the separate origin argument.
export function openPendingStore(directory) {
  const db = openPendingDatabase(directory);
  let previous;
  let insert;
  try {
    previous = db.prepare(`
      SELECT receipt, request_sha256, submitter, session_id, invocation_id, agent_id
      FROM submissions WHERE idempotency_key = ?
    `);
    insert = db.prepare(`
      INSERT INTO submissions (idempotency_key, receipt, request_sha256, submitter,
        session_id, invocation_id, agent_id, candidate_json, queued_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  } catch {
    db?.close();
    throw new Error("Pending expertise store is unavailable.");
  }

  return {
    submit(bytes, origin) {
      if (!validRuntimeIdentity(origin)) return { status: "unauthorized" };
      if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FORM_B_BYTES) {
        return { status: "invalid-request" };
      }
      const requestBytes = Buffer.from(bytes);
      const request = validatedRequest(requestBytes);
      if (!request) return { status: "invalid-request" };

      const requestHash = createHash("sha256").update(requestBytes).digest("hex");
      const submitter = `uid:${origin.uid}`;
      const { sessionId, invocationId, agentId } = origin;
      let began = false;
      try {
        db.exec("BEGIN IMMEDIATE");
        began = true;
        const prior = previous.get(request.key);
        if (prior) {
          db.exec("ROLLBACK");
          if (prior.request_sha256 !== requestHash || prior.submitter !== submitter ||
              prior.session_id !== sessionId || prior.invocation_id !== invocationId ||
              prior.agent_id !== agentId) {
            return { status: "conflict" };
          }
          return { status: "pending", receipt: prior.receipt };
        }

        const receipt = randomUUID();
        insert.run(request.key, receipt, requestHash, submitter, sessionId, invocationId,
          agentId, JSON.stringify(request.candidate), new Date().toISOString());
        db.exec("COMMIT");
        return { status: "pending", receipt };
      } catch {
        if (began) {
          try { db.exec("ROLLBACK"); } catch { /* SQLite may have rolled back already. */ }
        }
        return { status: "unavailable" };
      }
    },
    close() {
      db.close();
    },
  };
}
