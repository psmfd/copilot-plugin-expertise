import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createSecureContext } from "node:tls";

// CoreFoundation may initialize its own text encoding on macOS.
const allowed = process.platform === "darwin" ? ["LC_ALL", "__CF_USER_TEXT_ENCODING"] : ["LC_ALL"];
assert.ok(Object.keys(process.env).every(key => allowed.includes(key)));
assert.equal(process.env.LC_ALL, "C");
assert.equal(createHash("sha256").update(randomBytes(32)).digest().length, 32);
createSecureContext({ minVersion: "TLSv1.3" });
const db = new DatabaseSync(":memory:", { allowExtension: false });
try {
  db.exec("CREATE VIRTUAL TABLE docs USING fts5(body, tokenize='unicode61')");
  const search = db.prepare("SELECT count(*) AS hits FROM docs WHERE docs MATCH ?");
  db.exec("BEGIN IMMEDIATE; INSERT INTO docs VALUES ('cedarvalve'); SAVEPOINT draft");
  db.exec("INSERT INTO docs VALUES ('amberwillow'); ROLLBACK TO draft; RELEASE draft; COMMIT");
  assert.equal(search.get("cedarvalve").hits, 1);
  assert.equal(search.get("amberwillow").hits, 0);
  console.log(JSON.stringify({ node: process.versions.node, sqlite: process.versions.sqlite,
    platform: process.platform, arch: process.arch, fts5: true }));
} finally {
  db.close();
}
