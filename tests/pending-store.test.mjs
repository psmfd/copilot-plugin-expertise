import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, linkSync, lstatSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { promisify } from "node:util";

import { MAX_FORM_B_BYTES } from "../extensions/expertise/candidate-contract.mjs";
import { openPendingStore } from "../extensions/expertise/pending-store.mjs";
import { candidate, secretCanaries } from "./fixtures/expertise-candidates.mjs";

const key = "00000000-0000-4000-8000-000000000001";
const origin = { uid: process.geteuid(), sessionId: "session-1", invocationId: "invocation-1", agentId: "shell-expert" };
const run = promisify(execFile);
const workerModule = new URL("../extensions/expertise/pending-store.mjs", import.meta.url).href;

function fixture(t) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "expertise-pending-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, path: join(directory, "pending.sqlite3") };
}

function request(fields = {}) {
  return Buffer.from(JSON.stringify({ idempotencyKey: key, candidate, ...fields }));
}

function useStore(directory, callback) {
  const store = openPendingStore(directory);
  try {
    return callback(store);
  } finally {
    store.close();
  }
}

function submissions(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare("SELECT * FROM submissions").all();
  } finally {
    db.close();
  }
}

test("stores an exact pending proposal and returns its durable receipt after reopening", (t) => {
  const { directory, path } = fixture(t);
  const bytes = request();
  const first = useStore(directory, (store) => store.submit(bytes, origin));
  assert.equal(first.status, "pending");
  assert.match(first.receipt, /^[0-9a-f-]{36}$/);
  assert.deepEqual(useStore(directory, (store) => store.submit(bytes, origin)), first);
  const [row] = submissions(path);
  assert.equal(row.receipt, first.receipt);
  assert.equal(row.state, "pending");
  assert.equal(row.submitter, `uid:${origin.uid}`);
  assert.equal(row.agent_id, origin.agentId);
  assert.equal(row.session_id, origin.sessionId);
  assert.equal(row.invocation_id, origin.invocationId);
  assert.equal(row.request_sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.deepEqual(JSON.parse(row.candidate_json), candidate);
  assert.deepEqual(Buffer.from(JSON.parse(row.candidate_json).body), Buffer.from(candidate.body));
  assert.equal(lstatSync(path).mode & 0o777, 0o600);
});

test("rejects a same-key request with different exact bytes or runtime identity", (t) => {
  const { directory, path } = fixture(t);
  useStore(directory, (store) => {
    assert.equal(store.submit(request(), origin).status, "pending");
    assert.deepEqual(store.submit(Buffer.concat([request(), Buffer.from(" ")]), origin), { status: "conflict" });
    assert.deepEqual(store.submit(request({ candidate: { ...candidate, body: "Different" } }), origin), { status: "conflict" });
    for (const changed of [
      { uid: origin.uid + 1 },
      { sessionId: "another-session" },
      { invocationId: "another-invocation" },
      { agentId: "another-specialist" },
    ]) {
      assert.deepEqual(store.submit(request(), { ...origin, ...changed }), { status: "conflict" });
    }
  });
  assert.equal(submissions(path).length, 1);
});

test("rejects missing provenance, forged authority, oversized input, and secrets before writing", (t) => {
  const { directory, path } = fixture(t);
  useStore(directory, (store) => {
    assert.deepEqual(store.submit(request()), { status: "unauthorized" });
    assert.deepEqual(store.submit(request(), { ...origin, invocationId: "" }), { status: "unauthorized" });
    for (const input of [
      request({ uid: origin.uid }),
      request({ action: "approve" }),
      request({ idempotencyKey: secretCanaries[2] }),
      request({ candidate: { ...candidate, approved: true } }),
      request({ candidate: { ...candidate, body: secretCanaries[2] } }),
      request({ candidate: { ...candidate, hidden: secretCanaries[5] } }),
      Buffer.alloc(MAX_FORM_B_BYTES + 1),
      Buffer.from([0xff]),
      Buffer.from("{"),
    ]) {
      assert.deepEqual(store.submit(input, origin), { status: "invalid-request" });
    }
  });
  assert.equal(submissions(path).length, 0);
});

test("serializes concurrent cold opens and retries across worker processes", async (t) => {
  const { directory, path } = fixture(t);
  const worker = `
    import { openPendingStore } from ${JSON.stringify(workerModule)};
    const [directory, encoded, identity] = process.argv.slice(1);
    const store = openPendingStore(directory);
    try {
      console.log(JSON.stringify(store.submit(Buffer.from(encoded, "base64"), JSON.parse(identity))));
    } finally {
      store.close();
    }
  `;
  const results = await Promise.all(Array.from({ length: 8 }, async () => {
    const { stdout } = await run(process.execPath, [
      "--input-type=module", "-e", worker, directory, request().toString("base64"), JSON.stringify(origin),
    ]);
    return JSON.parse(stdout);
  }));
  assert.equal(results[0].status, "pending");
  for (const result of results) assert.deepEqual(result, results[0]);
  assert.equal(submissions(path).length, 1);
});

test("recovers after a worker dies with an uncommitted row and receipt", (t) => {
  const { directory, path } = fixture(t);
  useStore(directory, (store) => assert.equal(store.submit(request(), origin).status, "pending"));
  const interruptedKey = "00000000-0000-4000-8000-000000000002";
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE");
    db.prepare(\`
      UPDATE submissions SET idempotency_key = ?, receipt = 'uncommitted-receipt'
    \`).run(process.argv[2]);
    process.kill(process.pid, "SIGKILL");
  `, path, interruptedKey]);
  assert.equal(child.signal, "SIGKILL");
  assert.equal(lstatSync(path + "-journal").mode & 0o777, 0o600);
  const retry = useStore(directory, (store) => store.submit(request({ idempotencyKey: interruptedKey }), origin));
  assert.equal(retry.status, "pending");
  assert.notEqual(retry.receipt, "uncommitted-receipt");
  const rows = submissions(path);
  assert.equal(rows.length, 2);
  assert.ok(rows.some((row) => row.idempotency_key === key));
  assert.ok(rows.every((row) => row.receipt !== "uncommitted-receipt"));
});

test("refuses loose directory or file permissions, symlinks, hard links, and unexpected sidecars", (t) => {
  const { directory, path } = fixture(t);
  const refused = () => assert.throws(() => openPendingStore(directory), /^Error: Pending expertise store is unavailable\.$/);
  chmodSync(directory, 0o750);
  refused();
  chmodSync(directory, 0o700);

  const target = join(directory, "target");
  writeFileSync(target, "do not open", { mode: 0o600 });
  symlinkSync(target, path);
  refused();
  rmSync(path);
  linkSync(target, path);
  refused();
  rmSync(path);

  useStore(directory, () => {});
  chmodSync(path, 0o640);
  refused();
  chmodSync(path, 0o600);
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    symlinkSync(target, path + suffix);
    refused();
    rmSync(path + suffix);
  }
  const alias = join(directory, "alias");
  symlinkSync(directory, alias);
  assert.throws(() => openPendingStore(alias), /Pending expertise store is unavailable/);
});

test("refuses a database belonging to another application with no state change", (t) => {
  const { directory, path } = fixture(t);
  writeFileSync(path, "", { mode: 0o600 });
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA application_id = 53; CREATE TABLE unrelated (item TEXT);");
    assert.throws(() => openPendingStore(directory), /Pending expertise store is unavailable/);
    assert.equal(db.prepare("PRAGMA application_id").get().application_id, 53);
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema ORDER BY name").all().map(({ name }) => name), ["unrelated"]);
  } finally {
    db.close();
  }
});
