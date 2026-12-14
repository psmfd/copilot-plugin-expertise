import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { algorithms, keyId, verifyPair } from "../service/hybrid-signatures.mjs";
import { buildRelease } from "../scripts/build-service-release.mjs";
import { authorizeSelection, authorityRecord, catalogRecord, digest256, digest384, encode,
  rollbackRecord, verifyAuthority, verifyCatalog } from "../scripts/service-release-policy.mjs";
import { verifyRelease } from "../scripts/service-release-verifier.mjs";
import { dispatchVerified, initialTrust, updateDelegation } from "../scripts/service-release-trust.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { fixture } from "./service-admin-fixture.mjs";
import { disposableSigner } from "./service-signing-fixture.mjs";

const now = 10000;
const window = { validFrom: 5000, expires: 15000, sequence: 1 };
const root = disposableSigner("root");
const signer = disposableSigner();
const roots = root.publicKey;
const id = keyId("catalog", signer.publicKey);
function signed(purpose, data, provider = root) {
  const bytes = encode(data);
  return { bytes, signatures: provider.signer(purpose)(bytes) };
}
const delegate = (keys, extra) => signed("authority", authorityRecord({ ...window, authorized: keys, ...extra }));
const delegation = delegate([signer.publicKey]);
const authority = verifyAuthority(delegation, roots, null, now);
const layout = platformLayout("macos", "arm64");
const metadata = catalogRecord({ ...layout, ...window, version: "1.0.0", generation: "one", signer: id,
  manifestSha256: "a".repeat(64), operatorSha384: "b".repeat(96), files: [], schema: 2 });

test("every purpose rejects either missing or malformed signature and cross-purpose reuse", () => {
  for (const purpose of ["authority", "rollback", "operator", "manifest", "catalog"]) {
    const keys = ["authority", "rollback"].includes(purpose) ? root : signer;
    const { bytes, signatures } = signed(purpose, metadata, keys);
    const check = pair => verifyPair(purpose, bytes, pair, keys.publicKey);
    check(signatures);
    for (const name of algorithms(purpose)) {
      const partial = { ...signatures };
      delete partial[name];
      assert.throws(() => check(partial));
      const corrupt = Buffer.from(signatures[name]);
      corrupt[0] ^= 1;
      assert.throws(() => check({ ...signatures, [name]: corrupt }));
      assert.throws(() => check({ ...signatures, [name]: corrupt.subarray(1) }));
    }
    assert.throws(() => check({ ...signatures, optional: true }));
    const other = { authority: "rollback", rollback: "authority", operator: "manifest", manifest: "catalog", catalog: "operator" };
    assert.throws(() => verifyPair(other[purpose], bytes, signatures, keys.publicKey));
    assert.throws(() => verifyPair(purpose, Buffer.from("substitute"), signatures, keys.publicKey));
  }
});

test("authority rotation, revocation and policy sequence are independent of package selection", () => {
  const replacement = disposableSigner();
  const next = delegate([replacement.publicKey], { sequence: 2, revoked: [id] });
  const state = verifyAuthority(next, roots, authority.state, now);
  assert.ok(state.keys.has(keyId("catalog", replacement.publicKey)));
  assert.throws(() => verifyAuthority(delegation, roots, state.state, now));
  assert.throws(() => verifyAuthority(delegate([signer.publicKey], { sequence: 3 }), roots, state.state, now));
  assert.throws(() => verifyAuthority(next, disposableSigner("root").publicKey, null, now));
  assert.throws(() => verifyAuthority(next, roots, null, window.expires));
  assert.throws(() => verifyAuthority(next, roots, null, 1));
  assert.throws(() => verifyCatalog(signed("catalog", metadata, signer), state, layout, now));
  let bytes = encode(initialTrust(roots, delegation, now));
  updateDelegation({ read: () => bytes, commit(old, value) { assert.deepEqual(old, bytes); bytes = value; } },
    roots, next, now);
  assert.equal(JSON.parse(bytes).authority.sequence, 2);
});

test("catalog rejects unknown fields, unsupported targets, expiry and newer verifier requirements", () => {
  const verify = data => verifyCatalog(signed("catalog", data, signer), authority, layout, now);
  verify(metadata);
  for (const change of [{ target: "debian13" }, { arch: "x64" }, { expires: now }, { version: "01.2.3" },
    { minVerifier: 2 }, { sequence: 0 }, { generation: "../x" }, { signer: "a".repeat(96) }, { bypass: true }]) {
    assert.throws(() => verify({ ...metadata, ...change }));
  }
});

test("rollback requires a higher sequence, exact root permission and compatible schema", () => {
  const active = verifyCatalog(signed("catalog", metadata, signer), authority, layout, now).selection;
  const replacement = signed("catalog", { ...metadata, sequence: 2, generation: "two", version: "0.9.0" }, signer);
  const next = verifyCatalog(replacement, authority, layout, now).selection;
  const approval = signed("rollback", rollbackRecord(active, replacement.bytes, now + 1));
  assert.throws(() => authorizeSelection(next, active, null, roots, now));
  assert.throws(() => authorizeSelection(next, active, approval, roots, now + 1));
  for (const change of [{ digest: "b".repeat(96) }, { schema: 1 }, { schema: 3 }, { sequence: 1 }]) {
    assert.throws(() => authorizeSelection({ ...next, ...change }, active, approval, roots, now));
  }
  authorizeSelection(next, active, approval, roots, now);
  assert.throws(() => authorizeSelection(active, next, approval, roots, now));
});

function bundle(t) {
  const target = process.platform === "darwin" ? "macos" : "debian13";
  const { first, second, signing, anchor, layout } = fixture(t, 34219, target, process.arch);
  const base = dirname(anchor);
  const policy = { anchor: base, installerUid: process.getuid(), inspectAcl: () => true };
  const declaration = delegate([signing.publicKey]);
  const runtime = join(anchor, "runtime");
  mkdirSync(join(runtime, "releases"), { recursive: true });
  writeFileSync(join(base, "LICENSE"), "fixture");
  const pins = { definition: digest256(first.filesForBootstrap.definition) };
  for (const name of ["launcher", "identity", "platform", "install-bootstrap", "stage-generation"]) {
    writeFileSync(join(base, name), name);
    pins[name] = digest256(name);
  }
  function build(context, sequence) {
    const directory = join(runtime, "releases", context.release.generation);
    const release = buildRelease({ runtime: { root: context.source, expected: { ...context.release,
      publicKey: signing.publicKey }, layout, policy }, native: base, pins, output: directory,
      metadata: { ...window, sequence, version: sequence + ".0.0" },
      signOperator: signing.signer("operator"), signCatalog: signing.signer("catalog") });
    return { layout: { ...layout, runtime }, directory, generation: release.generation,
      roots, policy, delegation: declaration, previous: null, now, approvedCatalog: digest384(encode(release)) };
  }
  return { build, first, second };
}

test("the independent verifier rejects extra files, substitutions, missing PQ proof and mode changes", t => {
  const { build, first } = bundle(t);
  const inputs = build(first, 1);
  verifyRelease(inputs);
  const extra = join(inputs.directory, "operator/extra");
  writeFileSync(extra, "hidden");
  assert.throws(() => verifyRelease(inputs));
  unlinkSync(extra);
  for (const path of ["operator/platform", "operator/bin/node", "bootstrap/launcher", "runtime/manifest.ml-dsa-65.sig",
    "catalog.ml-dsa-65.sig", "operator.ed25519.sig", "operator/scripts/service-installer.mjs"]) {
    const file = join(inputs.directory, path);
    const bytes = readFileSync(file);
    unlinkSync(file);
    assert.throws(() => verifyRelease(inputs));
    const mode = ["operator/platform", "operator/bin/node", "bootstrap/launcher"].includes(path) ? 0o555 : 0o444;
    writeFileSync(file, bytes, { mode: 0o600 });
    assert.throws(() => verifyRelease(inputs));
    const altered = Buffer.from(bytes);
    altered[0] ^= 1;
    writeFileSync(file, altered);
    chmodSync(file, mode);
    assert.throws(() => verifyRelease(inputs));
    chmodSync(file, 0o600);
    writeFileSync(file, bytes);
    chmodSync(file, mode);
  }
  verifyRelease(inputs);
});

test("interruption preserves high-water mark and resumes only the same verified release", t => {
  const { build, first, second } = bundle(t);
  const one = build(first, 1);
  const two = build(second, 2);
  let bytes = encode(initialTrust(roots, one.delegation, now));
  let fail = false;
  const io = {
    read: () => bytes,
    commit(expected, next) { assert.deepEqual(bytes, expected); bytes = next; },
    run(path, { args, retained }) {
      assert.ok(path.endsWith("/operator"));
      if (args[0] === "upgrade") assert.equal(retained.selection.generation, "one");
      if (fail && !args[1]) throw new Error("interruption");
      return { command: args[0], status: args[1] ? "ready" : "stopped", dryRun: !!args[1] };
    },
  };
  const before = bytes;
  assert.throws(() => dispatchVerified(["install"], { ...one, approvedCatalog: null }, io));
  dispatchVerified(["install", "--dry-run"], one, io);
  assert.deepEqual(bytes, before);
  dispatchVerified(["install"], one, io);
  fail = true;
  assert.throws(() => dispatchVerified(["upgrade"], two, io), /interruption/);
  assert.equal(JSON.parse(bytes).pending, "upgrade");
  assert.throws(() => dispatchVerified(["install"], one, io));
  fail = false;
  dispatchVerified(["upgrade"], two, io);
  assert.equal(JSON.parse(bytes).pending, null);
  assert.equal(JSON.parse(bytes).active.sequence, 2);
  assert.throws(() => dispatchVerified(["upgrade"], one, io));
});

test("native trust publication refuses a non-root caller", t => {
  assert.notEqual(process.getuid(), 0);
  const { anchor } = fixture(t);
  const program = join(anchor, "trust");
  execFileSync("/usr/bin/cc", ["-std=gnu11", "-D_GNU_SOURCE", "-Wall", "-Wextra", "-Werror",
    "integrations/native/release-trust.c", "-o", program]);
  assert.equal(spawnSync(program, ["lock"]).status, 1);
});

test("retirement accepts only the exact expired catalog while its signer remains authorized", () => {
  const doc = signed("catalog", metadata, signer);
  const digest = digest384(doc.bytes);
  const expired = window.expires;
  const extended = verifyAuthority(delegate([signer.publicKey], { sequence: 2, expires: expired + 100 }),
    roots, authority.state, expired);
  assert.throws(() => verifyCatalog(doc, extended, layout, expired));
  verifyCatalog(doc, extended, layout, expired, digest);
  assert.throws(() => verifyCatalog(doc, extended, layout, expired, "0".repeat(96)));
  const frozen = verifyAuthority(delegate([], { sequence: 3, expires: expired + 100, revoked: [id] }),
    roots, extended.state, expired);
  assert.throws(() => verifyCatalog(doc, frozen, layout, expired, digest));
});

test("Debian catalogs bind the approved architecture", () => {
  for (const arch of ["arm64", "x64"]) {
    const doc = signed("catalog", { ...metadata, target: "debian13", arch }, signer);
    verifyCatalog(doc, authority, platformLayout("debian13", arch), now);
    assert.throws(() => verifyCatalog(doc, authority, platformLayout("debian13", arch === "x64" ? "arm64" : "x64"), now));
  }
});

test("authority updates reject damaged checkpoints before writing trust", () => {
  const start = initialTrust(roots, delegation, now);
  const active = verifyCatalog(signed("catalog", metadata, signer), authority, layout, now).selection;
  const retained = { ...active, generation: "old", digest: "c".repeat(96) };
  const state = { ...start, active };
  const invalid = [
    { ...start, pending: "install" },
    { ...state, pending: "upgrade" },
    { ...state, pending: "upgrade", retained },
    { ...state, pending: "install", retained },
    ...[{ sequence: 0 }, { digest: null }, { revoked: ["bad"] }, { extra: true }]
      .map(change => ({ ...state, authority: { ...state.authority, ...change } })),
    ...[{ schema: 0 }, { generation: "synthetic-one" }, { signer: null }, { manifestSha256: "" },
      { digest: null }, { version: "1.2" }, { extra: 1 }]
      .map(change => ({ ...state, active: { ...active, ...change } })),
  ];
  let writes = 0;
  for (const damaged of invalid) {
    assert.throws(() => updateDelegation({ read: () => encode(damaged), commit() { writes++; } },
      roots, delegation, now), /Untrusted service release/);
  }
  assert.equal(writes, 0);
});

test("a pinned catalog cannot silently repair contradictory checkpoint metadata", () => {
  const doc = signed("catalog", metadata, signer);
  const selection = verifyCatalog(doc, authority, layout, now).selection;
  authorizeSelection(selection, selection, null, roots, now);
  for (const change of [{ version: "0.0.1" }, { generation: "other" }, { schema: 4 },
    { signer: "1".repeat(96) }, { manifestSha256: "0".repeat(64) }]) {
    assert.throws(() => authorizeSelection(selection, { ...selection, ...change }, null, roots, now));
  }
});
