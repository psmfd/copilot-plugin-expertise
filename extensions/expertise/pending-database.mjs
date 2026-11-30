import { execFileSync } from "node:child_process";
import { closeSync, lstatSync, openSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";


const applicationId = 1163415637;
const schemaVersion = 2;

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
  db.exec("PRAGMA busy_timeout = 3000; PRAGMA trusted_schema = OFF; PRAGMA synchronous = EXTRA; PRAGMA foreign_keys = ON;");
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
      `);
    } else if (id !== applicationId || ![1, schemaVersion].includes(version)) {
      throw new Error("Unrecognized queue database.");
    }
    if (version < schemaVersion) {
      db.exec(`
        CREATE TABLE review_decisions (
          receipt TEXT PRIMARY KEY NOT NULL REFERENCES submissions(receipt) ON DELETE RESTRICT,
          action TEXT NOT NULL CHECK (action IN ('approved', 'rejected')),
          reviewer TEXT NOT NULL,
          reviewed_at TEXT NOT NULL,
          review_sha256 TEXT NOT NULL,
          create_sha256 TEXT NOT NULL,
          mechanism TEXT NOT NULL DEFAULT 'operator-tty-v1' CHECK (mechanism = 'operator-tty-v1'),
          confirmation_id TEXT UNIQUE NOT NULL
        ) STRICT;
        PRAGMA user_version = ${schemaVersion};
      `);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function openPendingDatabase(directory, { create = true } = {}) {
  const uid = process.geteuid();
  let db;
  try {
    requirePrivateDirectory(directory, uid);
    const path = join(directory, "pending.sqlite3");
    const journal = path + "-journal";
    for (const suffix of ["-wal", "-shm"]) {
      if (fileInfo(path + suffix)) throw new Error("Unexpected SQLite sidecar.");
    }
    // A concurrent commit can unlink the journal while lstat is in flight.
    requirePrivateFile(fileInfo(journal), uid, true);
    if (create) {
      try {
        closeSync(openSync(path, "wx", 0o600));
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
    const database = fileInfo(path);
    if (!database) throw new Error("Queue database disappeared.");
    requirePrivateFile(database, uid);
    db = new DatabaseSync(path, { allowExtension: false });
    initialize(db);

    return db;
  } catch {
    db?.close();
    throw new Error("Pending expertise store is unavailable.");
  }
}
