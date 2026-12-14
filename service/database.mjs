import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { validDigest } from "./installation-manifest.mjs";
import { validInstallationId } from "./service-config.mjs";
import { initializeSchema, migrateSchema, validateSchema } from "./migrations.mjs";
import { assertProtectedMetadata, inspectDatabaseFile, verifyProtectedDirectory } from "./protected-paths.mjs";

function reject() {
  throw new Error("Service database unavailable.");
}

function directory(path, policy, identity, empty) {
  if (!validInstallationId(identity?.installationId) || !validDigest(identity?.certificateSha256)) reject();
  const parent = dirname(path);
  verifyProtectedDirectory(parent, policy);
  const names = readdirSync(parent);
  // A journal after a crash needs explicit recovery. Never follow sidecars.
  if (empty ? names.length !== 0 : names.length !== 1 || names[0] !== basename(path)) reject();
}

function connect(path, info) {
  const before = lstatSync(path, { bigint: true });
  if (before.ino !== info.ino || before.dev !== info.dev || before.ctimeNs !== info.ctimeNs) reject();
  const db = new DatabaseSync(pathToFileURL(path).href + "?mode=rw", {
    allowExtension: false, enableDoubleQuotedStringLiterals: false, timeout: 1000,
  });
  try {
    const current = lstatSync(path, { bigint: true });
    if (db.location() !== path || current.dev !== info.dev || current.ino !== info.ino ||
        current.ctimeNs !== info.ctimeNs || current.nlink !== 1n) reject();
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON");
    if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "delete") reject();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// The caller must provision an empty, private database directory first.
// Preserve interrupted state for operator inspection. Never overwrite or retry.
export function initializeDatabase(path, policy, identity) {
  directory(path, policy, identity, true);
  const fd = openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  let info;
  try {
    info = fstatSync(fd, { bigint: true });
    assertProtectedMetadata(info, {
      directory: false, privateObject: true, uid: policy.serviceUid ?? policy.installerUid,
    });
    if (policy.inspectAcl(fd, { ancestor: false }) !== true) reject();
  } finally {
    closeSync(fd);
  }
  directory(path, policy, identity, false);
  const db = connect(path, info);
  try {
    initializeSchema(db, identity);
  } finally {
    db.close();
  }
  inspectDatabaseFile(path, policy);
}

export function migrateDatabase(path, policy, identity) {
  directory(path, policy, identity, false);
  const db = connect(path, inspectDatabaseFile(path, policy));
  try {
    migrateSchema(db, identity);
  } finally {
    db.close();
  }
}

export function openDatabase(path, policy, identity) {
  directory(path, policy, identity, false);
  const db = connect(path, inspectDatabaseFile(path, policy));
  try {
    validateSchema(db, identity);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
