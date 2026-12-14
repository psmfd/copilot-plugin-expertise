import { DatabaseSync } from "node:sqlite";
import { createDraftStore } from "./draft-store.mjs";
import { createSearchIndex } from "./search-index.mjs";

const applicationId = 0x45585054; // EXPT
export const schemaVersion = 2;

function reject() {
  throw new Error("Invalid service database.");
}

function transaction(db, action) {
  db.exec("BEGIN EXCLUSIVE");
  try {
    action();
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function baseline(db, identity) {
  db.exec("PRAGMA application_id = " + applicationId);
  db.exec("CREATE TABLE service_identity (singleton INTEGER PRIMARY KEY CHECK(singleton=1), " +
    "installation_id TEXT NOT NULL, certificate_sha256 TEXT NOT NULL) STRICT");
  db.prepare("INSERT INTO service_identity VALUES (1, ?, ?)").run(identity.installationId, identity.certificateSha256);
  createDraftStore(db);
  createSearchIndex(db);
  db.exec("PRAGMA user_version = 1");
}

function upgrade(db) {
  db.exec("CREATE INDEX expertise_drafts_staged ON expertise_drafts(staged_at, draft_id)");
  db.exec("PRAGMA user_version = 2");
}

function inventory(db) {
  return JSON.stringify(db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name"
  ).all());
}

// Reconstruct the expected catalog independently. Never run CREATE IF NOT
// EXISTS against a damaged installation to repair missing tables at startup.
export function validateSchema(db, identity, version = schemaVersion) {
  if (![1, schemaVersion].includes(version) ||
      db.prepare("PRAGMA application_id").get().application_id !== applicationId ||
      db.prepare("PRAGMA user_version").get().user_version !== version) reject();
  const reference = new DatabaseSync(":memory:");
  try {
    baseline(reference, identity);
    if (version === 2) upgrade(reference);
    if (inventory(db) !== inventory(reference)) reject();
  } finally {
    reference.close();
  }
  const rows = db.prepare("SELECT * FROM service_identity").all();
  if (rows.length !== 1 || rows[0].singleton !== 1 || rows[0].installation_id !== identity.installationId ||
      rows[0].certificate_sha256 !== identity.certificateSha256 ||
      db.prepare("PRAGMA integrity_check(1)").get().integrity_check !== "ok") reject();
}

export function initializeSchema(db, identity) {
  transaction(db, () => {
    if (inventory(db) !== "[]" || db.prepare("PRAGMA user_version").get().user_version !== 0 ||
        db.prepare("PRAGMA application_id").get().application_id !== 0) reject();
    baseline(db, identity);
    validateSchema(db, identity, 1);
    upgrade(db);
    validateSchema(db, identity);
  });
}

// Only explicit, offline administration may change an existing version.
export function migrateSchema(db, identity) {
  transaction(db, () => {
    const version = db.prepare("PRAGMA user_version").get().user_version;
    validateSchema(db, identity, version);
    if (version === 1) upgrade(db);
    validateSchema(db, identity);
  });
}
