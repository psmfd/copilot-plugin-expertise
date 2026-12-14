import assert from "node:assert/strict";
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constants, DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { initializeDatabase, migrateDatabase, openDatabase } from "../service/database.mjs";
import { createDraftStore } from "../service/draft-store.mjs";
import { migrateSchema } from "../service/migrations.mjs";
import { createSearchIndex } from "../service/search-index.mjs";
import { candidate } from "./fixtures/expertise-candidates.mjs";

const installationId = "00000000-0000-4000-8000-000000000001";
const identity = { installationId, certificateSha256: "1".repeat(64) };
const adapter = { id: "00000000-0000-4000-8000-000000000002" };
const request = Buffer.from(JSON.stringify({ idempotencyKey: installationId, candidate }));

function fixture(t) {
  const anchor = mkdtempSync(join(realpathSync(tmpdir()), "db fixture-"));
  t.after(() => rmSync(anchor, { recursive: true, force: true }));
  const parent = join(anchor, "database");
  mkdirSync(parent, { mode: 0o700 });
  const path = join(parent, "expertise.sqlite");
  const policy = { anchor, installerUid: process.getuid(), inspectAcl: () => true };
  return { anchor, path, policy, args: [path, policy, identity] };
}

function edit(path, sql) {
  const db = new DatabaseSync(path);
  try { db.exec(sql); } finally { db.close(); }
}

test("startup and upgrade cannot create state, installation cannot overwrite it", t => {
  const { path, args } = fixture(t);
  assert.throws(() => openDatabase(...args));
  assert.throws(() => migrateDatabase(...args));
  assert.throws(() => initializeDatabase(path, args[1], { ...identity, certificateSha256: "" }));
  assert.throws(() => initializeDatabase(path, args[1], { ...identity, installationId: "bad" }));
  assert.equal(existsSync(path), false);
  initializeDatabase(...args);
  const bytes = readFileSync(path);
  assert.throws(() => initializeDatabase(...args));
  assert.deepEqual(readFileSync(path), bytes);
});

test("one rollback-journal database preserves approved data and draft receipts on restart", t => {
  const { args } = fixture(t);
  initializeDatabase(...args);
  const db = openDatabase(...args);
  assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "delete");
  assert.equal(db.prepare("PRAGMA synchronous").get().synchronous, 2);
  assert.equal(db.prepare("PRAGMA trusted_schema").get().trusted_schema, 0);
  const receipt = createDraftStore(db).stage(request, adapter);
  assert.equal(receipt.status, "staged");
  createSearchIndex(db).replaceGeneration([{
    id: "synthetic-approved", collection: "expertise", state: "approved",
    title: "cedarvalve", body: "Synthetic approved expertise.", metadata: {}, source: "fixture",
  }], null);
  db.close();
  const next = openDatabase(...args);
  try {
    const store = createDraftStore(next);
    assert.deepEqual(store.stage(request, adapter), receipt);
    assert.equal(store.stage(Buffer.concat([request, Buffer.from(" ")]), adapter).status, "conflict");
    const index = createSearchIndex(next);
    assert.equal(index.readApproved({ id: "synthetic-approved" }).status, "ok");
    assert.equal(index.readApproved({ id: receipt.draftId }).status, "not-found");
  } finally { next.close(); }
});

test("migration interruption rolls back DDL and preserves receipts until explicit upgrade", t => {
  const { path, args } = fixture(t);
  initializeDatabase(...args);
  const db = new DatabaseSync(path);
  const receipt = createDraftStore(db).stage(request, adapter);
  db.exec("DROP INDEX expertise_drafts_staged; PRAGMA user_version=1");
  let interrupted = false;
  db.setAuthorizer((action, name, value) => {
    if (action === constants.SQLITE_PRAGMA && name === "user_version" && value === "2") {
      interrupted = true;
      return constants.SQLITE_DENY;
    }
    return constants.SQLITE_OK;
  });
  assert.throws(() => migrateSchema(db, identity));
  assert.equal(interrupted, true);
  assert.equal(db.isTransaction, false);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 1);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='expertise_drafts_staged'").get(), undefined);
  db.close();
  assert.throws(() => openDatabase(...args));
  migrateDatabase(...args);
  migrateDatabase(...args);
  const upgraded = openDatabase(...args);
  try {
    assert.equal(upgraded.prepare("PRAGMA user_version").get().user_version, 2);
    assert.deepEqual(createDraftStore(upgraded).stage(request, adapter), receipt);
  } finally { upgraded.close(); }
});

test("missing schema, altered identity and unknown versions fail without repair", t => {
  for (const sql of ["DROP TABLE expertise_drafts", "PRAGMA application_id=0", "PRAGMA user_version=3",
    "PRAGMA user_version=0", "CREATE TABLE extra(x)", "DELETE FROM service_identity",
    "UPDATE service_identity SET installation_id='wrong'", "UPDATE service_identity SET certificate_sha256='wrong'",
    "CREATE TRIGGER injected AFTER INSERT ON expertise_drafts BEGIN DELETE FROM expertise_drafts; END"]) {
    const { path, args } = fixture(t);
    initializeDatabase(...args);
    edit(path, sql);
    const bytes = readFileSync(path);
    assert.throws(() => openDatabase(...args));
    assert.throws(() => migrateDatabase(...args));
    assert.deepEqual(readFileSync(path), bytes);
  }
});

test("reject corrupt headers, WAL, sidecars, aliases, permission and ACL failures", t => {
  const { path, args, anchor, policy } = fixture(t);
  initializeDatabase(...args);
  const bytes = readFileSync(path);
  for (const extra of ["-journal", "-wal", "-shm", ".bak"]) {
    writeFileSync(path + extra, "synthetic");
    assert.throws(() => openDatabase(...args));
    rmSync(path + extra);
  }
  policy.inspectAcl = () => false;
  assert.throws(() => openDatabase(...args));
  policy.inspectAcl = () => true;
  chmodSync(path, 0o644);
  assert.throws(() => openDatabase(...args));
  chmodSync(path, 0o600);
  const alias = join(anchor, "other");
  linkSync(path, alias);
  assert.throws(() => openDatabase(...args));
  rmSync(alias);
  renameSync(path, alias);
  symlinkSync(alias, path);
  assert.throws(() => openDatabase(...args));
  rmSync(path);
  for (const invalid of [Buffer.alloc(0), Buffer.alloc(512), bytes.subarray(0, 101)]) {
    writeFileSync(path, invalid, { mode: 0o600 });
    assert.throws(() => openDatabase(...args));
  }
  writeFileSync(path, bytes);
  edit(path, "PRAGMA journal_mode=WAL");
  assert.throws(() => openDatabase(...args));
});
