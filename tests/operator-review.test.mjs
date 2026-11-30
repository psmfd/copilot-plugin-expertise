import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { openOperatorReview, piCreateHash } from "../extensions/expertise/operator-review.mjs";
import { openPendingStore } from "../extensions/expertise/pending-store.mjs";
import { runOperatorReview } from "../scripts/operator-review-terminal.mjs";
import { candidate, fullCandidate } from "./fixtures/expertise-candidates.mjs";

const [reviewer, submitterUid, secondReviewer] = [12000, 12001, 12002, 12003].filter((uid) => uid !== process.geteuid());
const submitter = { uid: submitterUid, sessionId: "session-a", invocationId: "child-a", agentId: "shell-expert" };
const key = "00000000-0000-4000-8000-000000000001";
const request = (value = candidate) => Buffer.from(JSON.stringify({ idempotencyKey: key, candidate: value }));

function seed(t, value = candidate) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "expertise-review-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const intake = openPendingStore(directory);
  const accepted = intake.submit(request(value), submitter);
  intake.close();
  assert.equal(accepted.status, "pending");
  return { directory, filename: join(directory, "pending.sqlite3"), receipt: accepted.receipt };
}

function withDatabase({ filename }, use) {
  const db = new DatabaseSync(filename);
  try {
    return use(db);
  } finally {
    db.close();
  }
}

function withReview({ directory }, uid, use) {
  const review = openOperatorReview(directory, uid);
  try {
    return use(review);
  } finally {
    review.close();
  }
}

test("upgrades C3 without changing the stored submission or idempotent receipt", (t) => {
  const fixture = seed(t, fullCandidate);
  const versionOne = withDatabase(fixture, (db) => {
    db.exec("DROP TABLE review_decisions; PRAGMA user_version = 1;");
    return db.prepare("SELECT * FROM submissions").get();
  });
  withReview(fixture, reviewer, (review) => {
    const preview = review.preview(fixture.receipt);
    assert.equal(preview.candidate.body, fullCandidate.body);
    assert.equal(review.decide(preview, "approved"), "approved");
  });
  withDatabase(fixture, (db) => {
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 2);
    assert.deepEqual(db.prepare("SELECT * FROM submissions").get(), versionOne);
    const row = db.prepare("SELECT * FROM review_decisions").get();
    assert.equal(row.action, "approved");
    assert.equal(row.reviewer, `uid:${reviewer}`);
    assert.equal(row.mechanism, "operator-tty-v1");
    assert.equal(row.create_sha256, piCreateHash(fullCandidate));
    assert.match(row.review_sha256, /^[0-9a-f]{64}$/);
    assert.match(row.confirmation_id, /^[0-9a-f-]{36}$/);
    assert.ok(Number.isFinite(Date.parse(row.reviewed_at)));
  });
  const intake = openPendingStore(fixture.directory);
  try {
    assert.deepEqual(intake.submit(request(fullCandidate), submitter), { status: "pending", receipt: fixture.receipt });
  } finally {
    intake.close();
  }
});

test("refuses self-review and keeps rejected decisions out of the pending queue", (t) => {
  const fixture = seed(t);
  withReview(fixture, submitter.uid, (review) => {
    assert.deepEqual(review.pendingReceipts(), []);
    assert.equal(review.preview(fixture.receipt), null);
  });
  withReview(fixture, reviewer, (review) => {
    const preview = review.preview(fixture.receipt);
    assert.equal(review.decide({ ...preview }, "approved"), "fresh-review-required");
    assert.equal(review.decide(preview, "rejected"), "rejected");
    assert.equal(review.decide(preview, "approved"), "fresh-review-required");
    assert.deepEqual(review.pendingReceipts(), []);
    assert.equal(review.preview(fixture.receipt), null);
  });
  assert.equal(withDatabase(fixture, (db) => db.prepare("SELECT action FROM review_decisions").get().action), "rejected");
});

test("binds exact candidate data and provenance and consumes a failed preview", (t) => {
  const fixture = seed(t, fullCandidate);
  withReview(fixture, reviewer, (review) => {
    const preview = review.preview(fixture.receipt);
    withDatabase(fixture, (db) => {
      const stored = db.prepare("SELECT candidate_json FROM submissions").get().candidate_json;
      const changed = JSON.parse(stored);
      changed.justification = "Different justification.";
      db.prepare("UPDATE submissions SET candidate_json = ?").run(JSON.stringify(changed));
    });
    assert.equal(review.decide(preview, "approved"), "fresh-review-required");
    const next = review.preview(fixture.receipt);
    assert.notEqual(next.recordHash, preview.recordHash);
    assert.equal(next.createHash, preview.createHash);
    withDatabase(fixture, (db) => db.exec("UPDATE submissions SET invocation_id = 'child-b';"));
    assert.equal(review.decide(next, "approved"), "fresh-review-required");
    withDatabase(fixture, (db) => db.prepare("UPDATE submissions SET invocation_id = ?").run(submitter.invocationId));
    const fresh = review.preview(fixture.receipt);
    assert.equal(fresh.recordHash, next.recordHash);
    assert.deepEqual(review.pendingReceipts(), [fixture.receipt]);
    assert.equal(review.decide(next, "approved"), "fresh-review-required");
    assert.equal(review.decide(fresh, "approved"), "approved");
  });
  assert.equal(withDatabase(fixture, (db) => db.prepare("SELECT count(*) AS count FROM review_decisions").get().count), 1);
});

test("allows just one decision for two simultaneously valid previews", (t) => {
  const fixture = seed(t);
  withReview(fixture, reviewer, (first) => {
    withReview(fixture, secondReviewer, (second) => {
      const previewA = first.preview(fixture.receipt);
      const previewB = second.preview(fixture.receipt);
      assert.equal(first.decide(previewA, "approved"), "approved");
      assert.equal(second.decide(previewB, "rejected"), "fresh-review-required");
    });
  });
  assert.equal(withDatabase(fixture, (db) => db.prepare("SELECT count(*) AS count FROM review_decisions").get().count), 1);
});

test("refuses an unknown schema and recovers an interrupted migration", (t) => {
  const fixture = seed(t);
  withDatabase(fixture, (db) => db.exec("DROP TABLE review_decisions; PRAGMA user_version = 1;"));
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE; CREATE TABLE review_decisions (uncommitted TEXT); PRAGMA user_version = 2;");
    process.kill(process.pid, "SIGKILL");
  `, fixture.filename]);
  assert.equal(child.signal, "SIGKILL");
  withReview(fixture, reviewer, (review) => assert.deepEqual(review.pendingReceipts(), [fixture.receipt]));
  withDatabase(fixture, (db) => db.exec("PRAGMA user_version = 99;"));
  assert.throws(() => openOperatorReview(fixture.directory, reviewer), /store is unavailable/);
});

test("rolls back an unsuccessful decision and requires a fresh preview", (t) => {
  const fixture = seed(t);
  withDatabase(fixture, (db) => db.exec(`
    CREATE TRIGGER fail_decision BEFORE INSERT ON review_decisions
    BEGIN SELECT RAISE(ABORT, 'synthetic interruption'); END;
  `));
  withReview(fixture, reviewer, (review) => {
    const preview = review.preview(fixture.receipt);
    assert.equal(review.decide(preview, "approved"), "fresh-review-required");
    assert.deepEqual(review.pendingReceipts(), [fixture.receipt]);
    withDatabase(fixture, (db) => db.exec("DROP TRIGGER fail_decision;"));
    assert.equal(review.decide(preview, "approved"), "fresh-review-required");
    assert.equal(review.decide(review.preview(fixture.receipt), "approved"), "approved");
  });
});

test("keeps the record pending after a reviewer dies before commit", (t) => {
  const fixture = seed(t);
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE");
    db.prepare(
      "INSERT INTO review_decisions " +
      "(receipt, action, reviewer, reviewed_at, review_sha256, create_sha256, confirmation_id) " +
      "VALUES (?, 'approved', ?, 'synthetic-time', 'synthetic-record', 'synthetic-create', 'interrupted')"
    ).run(process.argv[2], process.argv[3]);
    process.kill(process.pid, "SIGKILL");
  `, fixture.filename, fixture.receipt, `uid:${reviewer}`]);
  assert.equal(child.signal, "SIGKILL");
  withReview(fixture, reviewer, (review) => {
    assert.deepEqual(review.pendingReceipts(), [fixture.receipt]);
    assert.equal(review.decide(review.preview(fixture.receipt), "rejected"), "rejected");
  });
  const decision = withDatabase(fixture, (db) => db.prepare("SELECT * FROM review_decisions").get());
  assert.equal(decision.action, "rejected");
  assert.notEqual(decision.confirmation_id, "interrupted");
});

test("recovers a spilled decision from the hot rollback journal", (t) => {
  const fixture = seed(t, fullCandidate);
  const original = withDatabase(fixture, (db) => {
    // Preallocate enough pages to evict the dirty decision pages from the child cache.
    db.exec(`
      CREATE TABLE spill_fixture (payload BLOB NOT NULL) STRICT;
      WITH RECURSIVE pages(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM pages WHERE n < 32)
      INSERT INTO spill_fixture SELECT zeroblob(8192) FROM pages;
    `);
    return db.prepare("SELECT * FROM submissions").get();
  });
  const confirmation = "synthetic-uncommitted-spilled-decision";
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const [filename, receipt, actor, confirmation] = process.argv.slice(1);
    const db = new DatabaseSync(filename);
    db.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = EXTRA; PRAGMA cache_size = 4; PRAGMA cache_spill = ON;");
    db.exec("BEGIN IMMEDIATE");
    db.prepare(
      "INSERT INTO review_decisions " +
      "(receipt, action, reviewer, reviewed_at, review_sha256, create_sha256, confirmation_id) " +
      "VALUES (?, 'approved', ?, 'synthetic-time', 'synthetic-record', 'synthetic-create', ?)"
    ).run(receipt, actor, confirmation);
    db.exec("UPDATE spill_fixture SET payload = CAST(printf('%08192d', rowid) AS BLOB);");
    process.kill(process.pid, "SIGKILL");
  `, fixture.filename, fixture.receipt, `uid:${reviewer}`, confirmation], { encoding: "utf8", timeout: 10000 });
  assert.equal(child.signal, "SIGKILL", child.stderr);
  // Read both files before any SQLite connection can recover them.
  const journal = readFileSync(`${fixture.filename}-journal`);
  assert.ok(journal.length > 512);
  assert.equal(journal.subarray(0, 8).toString("hex"), "d9d505f920a163d7");
  assert.ok(readFileSync(fixture.filename).includes(confirmation), "the uncommitted decision reached the database file");

  withReview(fixture, reviewer, (review) => {
    assert.equal(readFileSync(fixture.filename).includes(confirmation), false);
    assert.deepEqual(review.pendingReceipts(), [fixture.receipt]);
    assert.deepEqual(withDatabase(fixture, (db) => db.prepare("SELECT * FROM submissions").get()), original);
    assert.equal(review.decide(review.preview(fixture.receipt), "rejected"), "rejected");
  });
  const decisions = withDatabase(fixture, (db) => db.prepare("SELECT receipt, action FROM review_decisions").all());
  assert.deepEqual(decisions.map(({ receipt, action }) => [receipt, action]), [[fixture.receipt, "rejected"]]);
});

test("pages the complete record before confirmation and escapes terminal controls", (t) => {
  const body = "beginning\r\n" + "content repeated on another line\n".repeat(140) + "tail\x1b\u202e";
  const fixture = seed(t, { ...candidate, body });
  let display = "";
  let pages = 0;
  let prompted = false;
  const terminal = {
    columns: 120,
    rows: 10,
    write: (text) => { display += text; },
    read(prompt) {
      if (prompt.startsWith("Enter one receipt")) return fixture.receipt;
      if (prompt.startsWith("Enter next")) {
        pages += 1;
        return "next";
      }
      assert.match(display, /beginning\\u\{d\}/);
      assert.match(display, /tail\\u\{1b\}\\u\{202e\}/);
      assert.doesNotMatch(display, /[\x1b\u202e]/);
      prompted = true;
      return /Enter (approve [0-9a-f]+) or /.exec(prompt)[1];
    },
  };
  withReview(fixture, reviewer, (review) => assert.equal(runOperatorReview(review, terminal), "approved"));
  assert.ok(pages > 20);
  assert.ok(prompted);
  const stored = withDatabase(fixture, (db) => db.prepare("SELECT candidate_json FROM submissions").get().candidate_json);
  assert.equal(JSON.parse(stored).body, body);
});

test("cancels a partially displayed review and refuses a prewritten decision", (t) => {
  const fixture = seed(t, { ...candidate, body: "repeated paragraph\n".repeat(140) });
  const partial = {
    columns: 80, rows: 10, write() {},
    read(prompt) {
      if (prompt.startsWith("Enter one receipt")) return fixture.receipt;
      assert.match(prompt, /^Enter next /);
      return "";
    },
  };
  withReview(fixture, reviewer, (review) => {
    assert.equal(runOperatorReview(review, partial), "cancelled");
    assert.equal(runOperatorReview(review, {
      ...partial, rows: 1000,
      read: (prompt) => prompt.startsWith("Enter one receipt") ? fixture.receipt : "approve",
    }), "cancelled");
    assert.deepEqual(review.pendingReceipts(), [fixture.receipt]);
  });
});
