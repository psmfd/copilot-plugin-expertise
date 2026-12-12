import assert from "node:assert/strict";
import { test } from "node:test";

import { createAdapterAuthorizer, createAdapterCredential } from "../service/adapter-auth.mjs";

test("adapter credentials grant only their configured expertise operations", () => {
  const search = createAdapterCredential(["expertise:search"]);
  const both = createAdapterCredential(["expertise:search", "expertise:stage"]);
  const authorize = createAdapterAuthorizer([search.record, both.record]);

  assert.deepEqual(authorize.authorize(search.credential, "expertise:search"), { id: search.record.id });
  assert.equal(authorize.authorize(search.credential, "expertise:stage"), null);
  assert.deepEqual(authorize.authorize(both.credential, "expertise:stage"), { id: both.record.id });
  for (const scope of ["expertise:approve", "expertise:publish", "handoffs:search"]) {
    assert.equal(authorize.authorize(both.credential, scope), null);
  }
});

test("rejects malformed, modified, and revoked credentials", () => {
  const { credential, record } = createAdapterCredential(["expertise:search"]);
  const authorize = createAdapterAuthorizer([record]);
  const replacement = credential.endsWith("A") ? "B" : "A";
  for (const value of [null, "", credential + ".", credential.slice(0, -1) + replacement, record.id]) {
    assert.equal(authorize.authorize(value, "expertise:search"), null);
  }
  assert.equal(createAdapterAuthorizer([]).authorize(credential, "expertise:search"), null);
  assert.equal(JSON.stringify(record).includes(credential), false);
  assert.equal(JSON.stringify(record).includes(credential.split(".")[1]), false);
});

test("rejects unsafe configuration and cannot mint review credentials", () => {
  assert.throws(() => createAdapterCredential(["expertise:approve"]));
  assert.throws(() => createAdapterCredential([]));
  assert.throws(() => createAdapterCredential(["expertise:search", "expertise:search"]));
  const { record } = createAdapterCredential(["expertise:stage"]);
  assert.throws(() => createAdapterAuthorizer([record, record]));
  assert.throws(() => createAdapterAuthorizer([{ ...record, digest: "not-a-digest" }]));
  assert.throws(() => createAdapterAuthorizer([{ ...record, scopes: ["expertise:approve"] }]));
  assert.throws(() => createAdapterAuthorizer([{ ...record, unknown: true }]));
});

test("issuance and reload require dense scope lists", () => {
  const { credential, record } = createAdapterCredential(["expertise:stage"]);
  const restored = createAdapterAuthorizer(JSON.parse(JSON.stringify([record])));
  assert.deepEqual(restored.authorize(credential, "expertise:stage"), { id: record.id });
  for (const scopes of [Array(1), [, "expertise:stage"], [undefined], ["expertise:search", "expertise:search"],
    ["expertise:approve"]]) {
    assert.throws(() => createAdapterCredential(scopes), /Invalid adapter scopes/);
    assert.throws(() => createAdapterAuthorizer([{ ...record, scopes }]), /Invalid adapter scopes/);
  }
});
