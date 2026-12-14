import { basename, dirname } from "node:path";
import { readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { initializeDatabase, migrateDatabase } from "../service/database.mjs";
import { readServiceIdentity } from "../service/lifecycle.mjs";
import { schemaVersion, validateSchema } from "../service/migrations.mjs";
import { inspectDatabaseFile, verifyProtectedDirectory } from "../service/protected-paths.mjs";

// Called as the dedicated service identity on a provisioned private tree.
// Running-service health comes from the supervisor. Never open a second
// descriptor in a process holding SQLite locks on the same database.
export function offlineState(layout, policy, installationId, operation = "inspect") {
  verifyProtectedDirectory(layout.temporary, policy);
  const { identity, tls } = readServiceIdentity(layout, policy, installationId, operation === "inspect-removal");
  tls.key.fill(0);
  const path = layout.database;
  const parent = dirname(path);
  verifyProtectedDirectory(parent, policy);
  if (operation === "initialize") initializeDatabase(path, policy, identity);
  else if (operation === "migrate") migrateDatabase(path, policy, identity);
  else if (operation !== "inspect" && operation !== "inspect-removal") throw new Error("Unsupported state operation.");
  const files = readdirSync(parent);
  if (files.length !== 1 || files[0] !== basename(path)) throw new Error("Unexpected private state.");
  inspectDatabaseFile(path, policy);
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false, timeout: 1000 });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON");
    const version = db.prepare("PRAGMA user_version").get().user_version;
    validateSchema(db, identity, version);
    return version === schemaVersion ? "ready" : "upgrade-required";
  } finally {
    db.close();
  }
}
