import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { observeSupervisor, supervisorPlan } from "../scripts/service-supervisor.mjs";
import { algorithms, keyId, verifyPair } from "../service/hybrid-signatures.mjs";
import { buildRelease } from "../scripts/build-service-release.mjs";
import { authorizeSelection, authorityRecord, catalogRecord, digest256, digest384, encode,
  recoveryRecord, verifyRecovery, rollbackRecord, verifyAuthority, verifyCatalog } from "../scripts/service-release-policy.mjs";
import { verifyRelease } from "../scripts/service-release-verifier.mjs";
import { containInstallation, dispatchVerified, initializeTrust, initialTrust, stageLocation, updateDelegation } from "../scripts/service-release-trust.mjs";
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
  for (const purpose of ["authority", "rollback", "resume", "contain", "operator", "manifest", "catalog"]) {
    const keys = ["authority", "rollback", "resume", "contain"].includes(purpose) ? root : signer;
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
    const other = { resume: "contain", contain: "resume", authority: "rollback", rollback: "authority", operator: "manifest", manifest: "catalog", catalog: "operator" };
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

function bundle(t, launcher = "launcher") {
  const target = process.platform === "darwin" ? "macos" : "debian13";
  const { first, second, signing, anchor, layout } = fixture(t, 34219, target, process.arch);
  const base = dirname(anchor);
  const policy = { anchor: base, installerUid: process.getuid(), inspectAcl: () => true };
  const declaration = delegate([signing.publicKey], { expires: 30000 });
  const runtime = join(anchor, "runtime");
  mkdirSync(join(runtime, "releases"), { recursive: true });
  writeFileSync(join(base, "LICENSE"), "fixture");
  const pins = { definition: digest256(first.filesForBootstrap.definition) };
  for (const name of ["launcher", "identity", "platform", "install-bootstrap", "stage-generation"]) {
    const content = name === "launcher" ? launcher : name;
    writeFileSync(join(base, name), content);
    pins[name] = digest256(content);
  }
  function build(context, sequence, extra = {}) {
    const directory = join(runtime, "releases", context.release.generation);
    const release = buildRelease({ runtime: { root: context.source, expected: { ...context.release,
      publicKey: signing.publicKey }, layout, policy }, native: base, pins, output: directory,
      metadata: { ...window, sequence, version: sequence + ".0.0" },
      signOperator: signing.signer("operator"), signCatalog: signing.signer("catalog"), ...extra });
    return { layout: { ...layout, runtime }, directory, generation: release.generation,
      roots, policy, reservation: context.reservation, delegation: declaration, previous: null, now, approvedCatalog: digest384(encode(release)) };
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
    hasSelection: () => true,
    read: () => bytes,
    commit(expected, next) { assert.deepEqual(bytes, expected); bytes = next; },
    run(path, { args, retained }) {
      assert.ok(path.endsWith("/operator"));
      if (args[0] === "upgrade") assert.equal(retained.selection.generation, "one");
      if (args[0] === "upgrade" && args[1]) {
        return { command: "upgrade", status: "ready", dryRun: true, desiredState: "stopped" };
      }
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
  const saved = bytes;
  assert.equal(dispatchVerified(["status"], two, io).status, "upgrade-incomplete");
  assert.deepEqual(bytes, saved);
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

test("invalid release metadata never reaches either signing provider", t => {
  const { build, first } = bundle(t);
  let calls = 0;
  const sign = () => { calls++; throw new Error("unexpected signature request"); };
  for (const bad of [{ sequence: 0 }, { version: "1.02.0" }, { expires: window.validFrom }, { minVerifier: 2 }]) {
    assert.throws(() => build(first, 1, { metadata: { ...window, version: "1.0.0", ...bad },
      signOperator: sign, signCatalog: sign }));
    assert.equal(calls, 0);
  }
});

test("a pinned 300 KiB launcher verifies without the metadata reader limit", t => {
  const launcher = Buffer.alloc(300 * 1024, 1);
  const { build, first } = bundle(t, launcher);
  assert.equal(verifyRelease(build(first, 1)).verified.pins.launcher, digest256(launcher));
});

test("stage retries accept exactly one of the incoming and published directories", t => {
  const { anchor } = fixture(t);
  const layout = { runtime: anchor };
  assert.throws(() => stageLocation(layout, "one"));
  mkdirSync(join(anchor, "incoming/one"), { recursive: true });
  assert.equal(stageLocation(layout, "one").operation, "stage");
  mkdirSync(join(anchor, "releases/one"), { recursive: true });
  assert.throws(() => stageLocation(layout, "one"));
  mkdirSync(join(anchor, "releases/two"));
  assert.equal(stageLocation(layout, "two").operation, "restage");
});

test("expired pending install needs exact root consent and reinstall keeps high-water protection", t => {
  const { build, first, second } = bundle(t);
  const one = build(first, 1);
  const two = build(second, 2);
  let bytes = encode(initialTrust(roots, one.delegation, now));
  let interrupt = true;
  const io = {
    hasSelection: () => false,
    read: () => bytes,
    commit(expected, next) { assert.deepEqual(bytes, expected); bytes = next; },
    run(path, { args, retained }) {
      assert.equal(retained, null);
      if (interrupt && !args[1]) throw new Error("interrupt");
      return { command: args[0], status: args[1] ? "ready" : "stopped", dryRun: !!args[1] };
    },
  };
  assert.throws(() => dispatchVerified(["install"], one, io), /interrupt/);
  interrupt = false;
  const installationId = "00000000-0000-4000-8000-000000000001";
  const expired = { ...one, now: 16000, reservation: { installationId } };
  const grant = recoveryRecord(bytes, installationId, 15001, 18000);
  const resume = signed("resume", grant);
  const contain = signed("contain", { ...grant, definition: "a".repeat(64) });
  assert.equal(verifyRecovery("contain", contain, roots, bytes, installationId, 16000).definition, "a".repeat(64));
  assert.throws(() => verifyRecovery("contain", contain, roots, bytes, installationId, 18000));
  assert.throws(() => verifyRecovery("contain", contain, roots, encode({}), installationId, 16000));
  assert.throws(() => dispatchVerified(["install"], expired, io));
  assert.throws(() => dispatchVerified(["install"], { ...expired, resume: contain }, io));
  assert.throws(() => dispatchVerified(["install"], { ...expired, resume, now: 18000 }, io));
  dispatchVerified(["install"], { ...expired, resume }, io);
  assert.throws(() => dispatchVerified(["install"], { ...expired, resume }, io));
  dispatchVerified(["install"], two, io);
  assert.equal(JSON.parse(bytes).active.sequence, 2);
  assert.throws(() => dispatchVerified(["install"], one, io));
});

test("independent containment checks registration and definition without dispatching an operator", t => {
  const { build, first } = bundle(t);
  const one = build(first, 1);
  const state = initialTrust(roots, one.delegation, now);
  state.active = verifyRelease(one).verified.selection;
  const bytes = encode(state);
  const installationId = "00000000-0000-4000-8000-000000000001";
  const base = one.policy.anchor;
  const supervisor = join(base, "unit");
  const layout = { ...platformLayout("debian13", "x64"), supervisor, configuration: join(base, "config") };
  const containment = signed("contain", recoveryRecord(bytes, installationId, 31000, 33000, digest256("definition")));
  const inputs = { ...one, layout, reservation: { installationId }, containment, now: 32000 };
  let stopped = false;
  let restarting = false;
  const query = () => ({ status: 0, stdout: "LoadState=loaded\nFragmentPath=" + supervisor + "\n" +
    (stopped ? "ActiveState=inactive\nMainPID=0\nUnitFileState=disabled" :
      restarting ? "ActiveState=activating\nSubState=auto-restart\nMainPID=0\nUnitFileState=enabled" :
      "ActiveState=active\nSubState=running\nMainPID=14\nUnitFileState=enabled") });
  const control = (_, __, operation, verify) => {
    assert.equal(operation, "stop");
    assert.ok(verify());
    stopped = true;
  };
  const contain = () => containInstallation(inputs, bytes, query, control);
  assert.throws(contain);
  writeFileSync(join(base, "registered.json"), encode({ installationId, unit: supervisor }), { mode: 0o600 });
  writeFileSync(supervisor, "wrong", { mode: 0o444 });
  assert.throws(contain);
  assert.equal(stopped, false);
  unlinkSync(supervisor);
  writeFileSync(supervisor, "definition", { mode: 0o444 });
  assert.equal(contain().status, "stopped");
  assert.ok(stopped);
  stopped = false;
  restarting = true;
  let requests = 0;
  const race = (...args) => {
    requests++;
    restarting = false;
    control(...args);
  };
  assert.equal(containInstallation(inputs, bytes, query, race).status, "stopped");
  assert.equal(containInstallation(inputs, bytes, query, race).status, "stopped");
  assert.equal(requests, 1);
});

test("initialization retries a visible first publication without resetting trust", () => {
  const input = { roots, delegation, firstProvisioning: true };
  let saved = null;
  let writes = 0;
  const io = {
    exists: () => saved !== null, read: () => saved,
    commit(previous, bytes) {
      assert.equal(previous, null);
      writes++;
      saved = bytes;
      throw new Error("directory sync failed");
    },
  };
  assert.throws(() => initializeTrust(io, input, now), /sync failed/);
  const initial = saved;
  initializeTrust(io, input, now);
  initializeTrust(io, input, now);
  assert.throws(() => initializeTrust(io, { ...input, firstProvisioning: false }, now));
  assert.throws(() => initializeTrust(io, { ...input, roots: disposableSigner("root").publicKey }, now));
  assert.throws(() => initializeTrust(io, { ...input, delegation: delegate([signer.publicKey], { sequence: 2 }) }, now));
  assert.throws(() => initializeTrust({ ...io, read() { throw new Error("bad ACL"); } }, input, now));
  for (const data of [Buffer.from("{"), encode({ ...JSON.parse(initial), pending: "install" }),
    encode({ ...JSON.parse(initial), active: { generation: "newer" } }), Buffer.concat([initial, Buffer.from(" ")])]) {
    saved = data;
    assert.throws(() => initializeTrust(io, input, now));
    assert.equal(saved, data);
  }
  assert.equal(writes, 1);
});

function transactionHarness(t, desiredState = "running") {
  const { build, first, second } = bundle(t);
  const one = build(first, 1);
  const two = build(second, 2);
  const io = {
    bytes: encode(initialTrust(roots, one.delegation, now)), calls: [],
    hasSelection: () => true,
    read() { return this.bytes; },
    commit(previous, next) {
      assert.deepEqual(previous, this.bytes);
      const step = JSON.parse(next).pending ? "begin" : "finish";
      if (this.fault === step) throw new Error("before " + step);
      this.bytes = next;
      if (this.fault === step + "-sync") throw new Error("after " + step);
    },
    run(_, request) {
      this.calls.push(request);
      const [command, option] = request.args;
      if (option) return { command, dryRun: true, status: "ready", desiredState };
      if (this.fault === "operator") throw new Error("operator interrupted");
      return { command, dryRun: false, status: command === "upgrade" ? this.outcome ?? desiredState : "stopped" };
    },
  };
  dispatchVerified(["install"], one, io);
  io.calls = [];
  return { io, one, two, upgrade: () => dispatchVerified(["upgrade"], two, io) };
}

for (const desired of ["running", "stopped"]) {
  test("finalization persists " + desired + " intent across publication failures", t => {
    const { io, two, upgrade } = transactionHarness(t, desired);
    const original = io.bytes;
    io.fault = "begin";
    assert.throws(upgrade, /before begin/);
    assert.deepEqual(io.bytes, original);
    assert.ok(io.calls.every(c => c.args[1] === "--dry-run"));
    io.fault = "begin-sync";
    assert.throws(upgrade, /after begin/);
    const checkpoint = io.bytes;
    const intent = { installationId: two.reservation.installationId, desiredState: desired };
    assert.deepEqual(JSON.parse(checkpoint).upgradeIntent, intent);
    io.fault = null;
    io.outcome = desired === "running" ? "stopped" : "running";
    assert.throws(upgrade);
    assert.deepEqual(io.bytes, checkpoint);
    io.outcome = desired;
    io.fault = "finish";
    assert.throws(upgrade, /before finish/);
    assert.deepEqual(io.bytes, checkpoint);
    assert.deepEqual(io.calls.at(-1).upgradeIntent, intent);
    assert.equal(io.calls.at(-1).beginning, false);
    io.fault = "finish-sync";
    assert.throws(upgrade, /after finish/);
    const complete = io.bytes;
    assert.equal(JSON.parse(complete).pending, null);
    assert.equal(JSON.parse(complete).upgradeIntent, null);
    assert.equal(JSON.parse(complete).retained, null);
    io.fault = null;
    assert.equal(upgrade().status, desired);
    assert.deepEqual(io.bytes, complete);
  });
}

test("ordinary stop during upgrade preserves both releases and requires current authorization", t => {
  const { io, one, two, upgrade } = transactionHarness(t);
  io.fault = "operator";
  assert.throws(upgrade, /operator interrupted/);
  assert.equal(io.calls.at(-1).beginning, true);
  io.fault = null;
  const saved = io.bytes;
  for (let i = 0; i < 2; ++i) {
    assert.equal(dispatchVerified(["stop"], two, io).status, "stopped");
    assert.deepEqual(io.bytes, saved);
    assert.equal(io.calls.at(-1).retained.selection.generation, "one");
    assert.equal(io.calls.at(-1).upgradeIntent.desiredState, "running");
  }
  const count = io.calls.length;
  for (const op of ["start", "restart", "install", "uninstall", "verify"]) {
    assert.throws(() => dispatchVerified([op], two, io));
  }
  assert.throws(() => dispatchVerified(["stop"], one, io));
  assert.throws(() => dispatchVerified(["stop"], { ...two, now: 16000 }, io));
  assert.throws(() => dispatchVerified(["stop"], { ...two, resume: {} }, io));
  assert.throws(() => dispatchVerified(["stop"], { ...two, reservation: { installationId: "foreign" } }, io));
  assert.deepEqual(io.bytes, saved);
  const frozen = delegate([], { sequence: 2, revoked: [JSON.parse(saved).active.signer] });
  updateDelegation(io, roots, frozen, now);
  assert.throws(() => dispatchVerified(["stop"], { ...two, delegation: frozen }, io));
  assert.equal(io.calls.length, count);
});

test("v1 upgrades require an exact protected marker and v2 upgrades require well-formed intent", t => {
  const { io, two, upgrade } = transactionHarness(t);
  const legacy = state => {
    const { upgradeIntent, ...prior } = state;
    return encode({ ...prior, version: 1 });
  };
  io.bytes = legacy(JSON.parse(io.bytes));
  const old = io.bytes;
  dispatchVerified(["upgrade", "--dry-run"], two, io);
  assert.equal(io.bytes, old);
  io.fault = "operator";
  assert.throws(upgrade, /operator interrupted/);
  const state = JSON.parse(io.bytes);
  assert.equal(state.version, 2);
  const prior = legacy(state);
  for (const upgradeIntent of [null, {}, { ...state.upgradeIntent, desiredState: "other" },
    { ...state.upgradeIntent, installationId: "bad" }, { ...state.upgradeIntent, extra: true }]) {
    io.bytes = encode({ ...state, upgradeIntent });
    assert.throws(upgrade, /Untrusted service release/);
  }
  io.bytes = prior;
  const config = ({ generation, manifestSha256 }) => ({ version: 1, generation, manifestSha256, ...two.reservation });
  const marker = { previous: config(state.retained), next: config(state.active), resume: true };
  for (const invalid of [null, { ...marker, resume: 1 }, { ...marker, next: marker.previous },
    { ...marker, previous: { ...marker.previous, serviceUid: 900 } }]) {
    io.readUpgrade = () => encode(invalid);
    assert.throws(() => dispatchVerified(["stop"], two, io), /Untrusted service release/);
    assert.throws(upgrade);
    assert.deepEqual(io.bytes, prior);
  }
  io.readUpgrade = () => encode(marker);
  assert.throws(upgrade, /operator interrupted/);
  assert.deepEqual(JSON.parse(io.bytes).upgradeIntent, state.upgradeIntent);
  io.fault = null;
  assert.equal(upgrade().status, "running");
});

test("markerless v1 stop contains only a verified retired upgrade and never recovers intent", t => {
  const { io, one, two, upgrade } = transactionHarness(t);
  io.fault = "finish";
  assert.throws(upgrade, /before finish/);
  const { upgradeIntent, ...state } = JSON.parse(io.bytes);
  const saved = encode({ ...state, version: 1 });
  io.bytes = Buffer.from(saved);
  io.readUpgrade = () => null;
  io.fault = null;
  io.calls = [];
  let commits = 0;
  io.commit = () => { commits++; };
  const base = two.policy.anchor;
  const configuration = join(base, "config");
  const generations = join(base, "generations");
  const supervisor = join(base, "unit");
  two.layout = { ...two.layout, configuration, generations, supervisor };
  mkdirSync(generations);
  const config = encode({ version: 1, ...two.reservation, generation: state.active.generation,
    manifestSha256: state.active.manifestSha256 });
  const receipt = join(base, "registered.json");
  const registration = encode({ installationId: two.reservation.installationId, unit: supervisor });
  const definition = readFileSync(join(two.directory, "bootstrap/definition"));
  const stop = () => dispatchVerified(["stop"], two, io);
  let requests = 0;
  io.query = (_, args) => {
    if (two.layout.target === "macos") {
      const label = '"io.github.psmfd.copilot-expertise"';
      if (!requests) return { status: 0, stdout: "state = waiting\npath = " + supervisor };
      return args[0] === "print" ? { status: 113, stderr: "Could not find service " + label }
        : { status: 0, stdout: "disabled services\n" + label + " => disabled" };
    }
    return { status: 0, stdout: "LoadState=loaded\nFragmentPath=" + supervisor + "\nMainPID=0\n" +
      (requests ? "ActiveState=inactive\nUnitFileState=disabled" :
        "ActiveState=activating\nSubState=auto-restart\nUnitFileState=enabled") };
  };
  io.control = (_, __, operation, verify) => {
    assert.equal(operation, "stop");
    assert.ok(verify());
    requests++;
  };
  for (const [path, data, mode] of [[configuration, config, 0o444], [receipt, registration, 0o600],
    [supervisor, definition, 0o444]]) writeFileSync(path, data, { mode });
  for (const path of [configuration + ".removing", configuration + ".upgrade",
    join(generations, "one"), join(generations, ".retiring-one")]) {
    writeFileSync(path, "conflict");
    assert.throws(stop);
    unlinkSync(path);
  }
  // The checkpoint may have been published before the marker was created.
  // A still-selected predecessor requires separate containment authority.
  unlinkSync(configuration);
  writeFileSync(configuration, encode({ ...JSON.parse(config), generation: state.retained.generation,
    manifestSha256: state.retained.manifestSha256 }), { mode: 0o444 });
  assert.throws(stop);
  assert.throws(upgrade);
  assert.equal(requests, 0);
  assert.deepEqual(io.bytes, saved);
  const grant = recoveryRecord(saved, two.reservation.installationId, 31000, 33000, digest256(definition));
  const emergency = { ...two, now: 32000, containment: signed("contain", grant) };
  assert.throws(() => containInstallation(two, saved, io.query, io.control));
  assert.equal(requests, 0);
  assert.equal(containInstallation(emergency, saved, io.query, io.control).status, "stopped");
  assert.equal(requests, 1);
  assert.deepEqual(io.bytes, saved);

  // Restore the separate replacement-selected scenario.
  requests = 0;
  for (const change of [{ generation: "one" }, { manifestSha256: "0".repeat(64) }, { port: 42001 }]) {
    unlinkSync(configuration);
    writeFileSync(configuration, encode({ ...JSON.parse(config), ...change }), { mode: 0o444 });
    assert.throws(stop);
  }
  unlinkSync(configuration);
  writeFileSync(configuration, config, { mode: 0o444 });
  writeFileSync(receipt, "wrong");
  assert.throws(stop);
  writeFileSync(receipt, registration);
  unlinkSync(supervisor);
  writeFileSync(supervisor, "wrong", { mode: 0o444 });
  assert.throws(stop);
  unlinkSync(supervisor);
  writeFileSync(supervisor, definition, { mode: 0o444 });
  assert.throws(() => dispatchVerified(["stop"], one, io));
  assert.throws(() => dispatchVerified(["stop"], { ...two, now: 16000 }, io));
  assert.throws(() => dispatchVerified(["stop"], { ...two, resume: {} }, io));
  const control = io.control;
  io.control = (...args) => {
    writeFileSync(configuration + ".upgrade", "late conflict");
    control(...args);
  };
  assert.throws(stop);
  unlinkSync(configuration + ".upgrade");
  io.control = control;
  assert.equal(requests, 0);
  for (let i = 0; i < 2; i++) assert.deepEqual(stop(), { command: "stop", status: "stopped", dryRun: false });
  assert.equal(requests, 1);
  assert.throws(upgrade, /Untrusted service release/);
  assert.equal(dispatchVerified(["status"], two, io).status, "upgrade-incomplete");
  assert.equal(io.calls.length, 0);
  assert.equal(commits, 0);
  assert.deepEqual(io.bytes, saved);
});

test("macOS containment unloads a verified KeepAlive job between attempts and confirms disabled", t => {
  const { build, first } = bundle(t);
  const one = build(first, 1);
  const state = initialTrust(roots, one.delegation, now);
  state.active = verifyRelease(one).verified.selection;
  const bytes = encode(state);
  const { installationId } = one.reservation;
  const base = one.policy.anchor;
  const supervisor = join(base, "unit");
  const layout = { ...platformLayout("macos", "arm64"), supervisor, configuration: join(base, "config") };
  const containment = signed("contain", recoveryRecord(bytes, installationId, 31000, 33000, digest256("definition")));
  const inputs = { ...one, layout, containment, now: 32000 };
  writeFileSync(join(base, "registered.json"), encode({ installationId, unit: supervisor }), { mode: 0o600 });
  writeFileSync(supervisor, "definition", { mode: 0o444 });
  const label = '"io.github.psmfd.copilot-expertise"';
  const loaded = "state = spawn scheduled\npath = " + supervisor;
  let report = loaded;
  let disabled = false;
  const query = (_, args) => {
    if (args[0] === "print-disabled") return { status: 0,
      stdout: "disabled services\n" + label + (disabled ? " => disabled" : " => enabled") };
    return report === null ? { status: 113, stderr: "Could not find service " + label }
      : { status: 0, stdout: report };
  };
  const actions = [];
  const control = (target, arch, operation, verify) => {
    for (const [, action] of supervisorPlan(target, arch, operation)) {
      assert.ok(verify());
      actions.push(action);
      if (action === "disable") disabled = true;
      if (action === "bootout") report = null;
    }
  };
  const stop = () => containInstallation(inputs, bytes, query, control);
  assert.throws(() => observeSupervisor(layout, true, query));
  for (const invalid of ["state = waiting", loaded + "-other", loaded + "\npath = /foreign"]) {
    report = invalid;
    assert.throws(stop);
  }
  assert.deepEqual(actions, []);
  report = loaded;
  // A successful command alone cannot prove the job was unloaded.
  assert.throws(() => containInstallation(inputs, bytes, query, () => {}), /Untrusted service release/);
  assert.equal(stop().status, "stopped");
  assert.equal(stop().status, "stopped");
  assert.deepEqual(actions, ["disable", "bootout"]);
  assert.equal(disabled, true);
  assert.equal(report, null);
});
