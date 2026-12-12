import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { createDraftStore } from "../service/draft-store.mjs";
import { createQualificationDraftStore } from "./qualification-drafts.mjs";
import { candidate, secretCanaries } from "./fixtures/expertise-candidates.mjs";

const key = "00000000-0000-4000-8000-000000000001";
const otherKey = "00000000-0000-4000-8000-000000000002";
const adapter = { id: "00000000-0000-4000-8000-000000000003" };
const otherAdapter = { id: "00000000-0000-4000-8000-000000000004" };
const request = (fields = {}) => Buffer.from(JSON.stringify({ idempotencyKey: key, candidate, ...fields }));

function fixture(t, options) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  return { db, store: createDraftStore(db, options) };
}

test("stages exact validated content and returns the same draft ID on retry", (t) => {
  const { db, store } = fixture(t);
  const bytes = request();
  const result = store.stage(bytes, adapter);
  assert.equal(result.status, "staged");
  assert.match(result.draftId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(store.stage(bytes, adapter), result);
  const row = db.prepare("SELECT * FROM expertise_drafts").get();
  assert.equal(row.adapter_id, adapter.id);
  assert.deepEqual(JSON.parse(row.candidate_json), candidate);
  assert.equal(JSON.parse(row.candidate_json).body, candidate.body);
  assert.deepEqual(Object.keys(result).sort(), ["draftId", "status"]);
});

test("rejects reused keys with changed bytes or a different adapter", (t) => {
  const { store } = fixture(t);
  assert.equal(store.stage(request(), adapter).status, "staged");
  assert.deepEqual(store.stage(Buffer.concat([request(), Buffer.from(" ")]), adapter), { status: "conflict" });
  assert.deepEqual(store.stage(request(), otherAdapter), { status: "conflict" });
});

test("rejects unauthenticated, malformed, secret-bearing, and approval requests", (t) => {
  const { db, store } = fixture(t);
  assert.deepEqual(store.stage(request(), {}), { status: "unauthorized" });
  for (const bytes of [
    request({ approval: true }),
    request({ candidate: { ...candidate, approved: true } }),
    request({ candidate: { ...candidate, body: secretCanaries[0] } }),
    request({ candidate: { ...candidate, unknown: secretCanaries[2] } }),
    request({ candidate: { ...candidate, title: "" } }),
    request({ candidate: { ...candidate, title: "\ud800" } }),
    request({ candidate: { ...candidate, body: " \n" } }),
    request({ candidate: { ...candidate, source: "bad\0source" } }),
    Buffer.from([0xff]),
    Buffer.from("{"),
  ]) {
    assert.deepEqual(store.stage(bytes, adapter), { status: "invalid-request" });
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM expertise_drafts").get().count, 0);
});

test("enforces capacity without breaking idempotent retries", (t) => {
  const { store } = fixture(t, { maxDrafts: 1 });
  const first = store.stage(request(), adapter);
  assert.equal(first.status, "staged");
  assert.deepEqual(store.stage(request(), adapter), first);
  assert.deepEqual(store.stage(request({ idempotencyKey: otherKey }), adapter), { status: "capacity-exceeded" });
});

test("retains staged receipts across database reopen", (t) => {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "expertise-drafts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.sqlite3");
  let db = new DatabaseSync(path);
  let first;
  try {
    first = createDraftStore(db).stage(request(), adapter);
    assert.equal(first.status, "staged");
    assert.match(first.draftId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    db.close();
  }
  db = new DatabaseSync(path);
  try {
    assert.deepEqual(createDraftStore(db).stage(request(), adapter), first);
    assert.equal(db.prepare("SELECT count(*) AS count FROM expertise_drafts").get().count, 1);
  } finally {
    db.close();
  }
});

test("per-adapter admission leaves other writers room and preserves retries at both limits", (t) => {
  const { db, store } = fixture(t, { maxDrafts: 3, maxDraftsPerAdapter: 2 });
  const third = request({ idempotencyKey: "00000000-0000-4000-8000-000000000005" });
  const fourth = request({ idempotencyKey: "00000000-0000-4000-8000-000000000006" });
  const first = store.stage(request(), adapter);
  assert.equal(first.status, "staged");
  assert.equal(store.stage(request({ idempotencyKey: otherKey }), adapter).status, "staged");
  const reopened = createDraftStore(db, { maxDrafts: 3, maxDraftsPerAdapter: 2 });
  assert.equal(reopened.stage(third, adapter).status, "capacity-exceeded");
  assert.deepEqual(reopened.stage(request(), adapter), first);
  const second = store.stage(third, otherAdapter);
  assert.equal(second.status, "staged");
  assert.equal(store.stage(fourth, otherAdapter).status, "capacity-exceeded");
  assert.deepEqual(store.stage(third, otherAdapter), second);
  assert.deepEqual(store.stage(request(), adapter), first);
  assert.equal(store.stage(request(), otherAdapter).status, "conflict");
  assert.equal(db.prepare("SELECT count(*) AS n FROM expertise_drafts").get().n, 3);
});

test("draft policy rejects invalid limits and defaults to half the shared capacity", (t) => {
  const { db, store } = fixture(t, { maxDrafts: 4 });
  for (const maxDraftsPerAdapter of [0, -1, 1.5, NaN, 4, 5, "1", null]) {
    assert.throws(() => createDraftStore(db, { maxDrafts: 4, maxDraftsPerAdapter }), /capacity/);
  }
  for (const idempotencyKey of [key, otherKey]) {
    assert.equal(store.stage(request({ idempotencyKey }), adapter).status, "staged");
  }
  assert.equal(store.stage(request({ idempotencyKey: otherAdapter.id }), adapter).status, "capacity-exceeded");
});

test("probe envelopes fail closed outside qualification and never consume a writer slot", (t) => {
  const { db, store } = fixture(t);
  const synthetic = createQualificationDraftStore(db, { maxDrafts: 1 });
  const envelope = (extra = {}) => Buffer.from(JSON.stringify({
    qualification: { candidate, idempotencyKey: key }, ...extra,
  }));
  assert.equal(store.stage(envelope(), adapter).status, "invalid-request");
  assert.equal(synthetic.stage(envelope({ candidate, idempotencyKey: key }), adapter).status, "invalid-request");
  assert.equal(synthetic.stage(envelope(), adapter).status, "staged");
  assert.equal(db.prepare("SELECT count(*) AS n FROM expertise_drafts").get().n, 0);
  const receipt = synthetic.stage(request(), adapter);
  assert.equal(receipt.status, "staged");
  const probe = synthetic.stage(envelope(), adapter);
  assert.equal(probe.status, "staged");
  assert.notEqual(probe.draftId, receipt.draftId);
  assert.deepEqual(store.stage(request(), adapter), receipt);
});
