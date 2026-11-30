import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";

import { acceptCandidates, MAX_FORM_B_BYTES } from "./candidate-contract.mjs";

const applicationId = 1163415637;
const schemaVersion = 1;
const idempotencyKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const runtimeIdPattern = /^[A-Za-z0-9_.:-]{1,128}$/;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function fileInfo(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

function requirePrivateDirectory(directory, uid) {
  if (!isAbsolute(directory) || realpathSync(directory) !== directory) {
    throw new Error("Queue directory must be canonical.");
  }
  if (process.platform === "darwin") {
    // Inspect the modes and ACLs on the same descriptors before opening SQLite.
    const checker = fileURLToPath(new URL("./pending-store-macos-acl.py", import.meta.url));
    execFileSync("/usr/bin/python3", ["-I", "-B", checker, directory], {
      env: { LC_ALL: "C" }, stdio: "ignore", timeout: 5000, killSignal: "SIGKILL",
    });
    return;
  }
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o7777) !== 0o700) {
    throw new Error("Queue directory must be worker-owned and private.");
  }

  for (let parent = dirname(directory); ; parent = dirname(parent)) {
    const ancestor = lstatSync(parent);
    const sharedTemp = ancestor.uid === 0 && (ancestor.mode & 0o1000);
    if (!ancestor.isDirectory() || (ancestor.uid !== uid && ancestor.uid !== 0) ||
        (!sharedTemp && (ancestor.mode & 0o022))) {
      throw new Error("Queue ancestor is outside the worker boundary.");
    }
    if (parent === dirname(parent)) break;
  }
}

function requirePrivateFile(info, uid, allowUnlinked = false) {
  if (!info) return;
  const linksValid = info.nlink === 1 || (allowUnlinked && info.nlink === 0);
  if (!info.isFile() || !linksValid || info.uid !== uid || (info.mode & 0o7777) !== 0o600) {
    throw new Error("Queue file must be a worker-owned private regular file.");
  }
}

function initialize(db) {
  db.exec("PRAGMA busy_timeout = 3000; PRAGMA trusted_schema = OFF; PRAGMA synchronous = EXTRA;");
  if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "delete") {
    throw new Error("Queue requires SQLite rollback journaling.");
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const id = db.prepare("PRAGMA application_id").get().application_id;
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (id === 0 && version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
      db.exec(`
        CREATE TABLE submissions (
          idempotency_key TEXT PRIMARY KEY NOT NULL,
          receipt TEXT UNIQUE NOT NULL,
          request_sha256 TEXT NOT NULL,
          submitter TEXT NOT NULL,
          session_id TEXT NOT NULL,
          invocation_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          candidate_json TEXT NOT NULL,
          state TEXT NOT NULL DEFAULT 'pending' CHECK (state = 'pending'),
          queued_at TEXT NOT NULL
        ) STRICT;
        PRAGMA application_id = ${applicationId};
        PRAGMA user_version = ${schemaVersion};
      `);
    } else if (id !== applicationId || version !== schemaVersion) {
      throw new Error("Unrecognized queue database.");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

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
  const uid = process.geteuid();
  let db;
  let previous;
  let insert;
  try {
    requirePrivateDirectory(directory, uid);
    const path = join(directory, "pending.sqlite3");
    const journal = path + "-journal";
    for (const suffix of ["-wal", "-shm"]) {
      if (fileInfo(path + suffix)) throw new Error("Unexpected SQLite sidecar.");
    }
    // A concurrent commit can unlink the journal while lstat is in flight.
    requirePrivateFile(fileInfo(journal), uid, true);
    try {
      closeSync(openSync(path, "wx", 0o600));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const database = fileInfo(path);
    if (!database) throw new Error("Queue database disappeared.");
    requirePrivateFile(database, uid);
    db = new DatabaseSync(path, { allowExtension: false });
    initialize(db);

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
