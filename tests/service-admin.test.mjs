import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync,
  renameSync, symlinkSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { administer, runAdmin } from "../scripts/service-admin.mjs";
import { fixture } from "./service-admin-fixture.mjs";

function snapshot(root) {
  const hash = createHash("sha256");
  function visit(path) {
    const info = lstatSync(path, { bigint: true });
    hash.update([path, info.ino, info.ctimeNs, info.mode].join("/"));
    if (info.isFile()) hash.update(readFileSync(path));
    if (info.isDirectory()) for (const name of readdirSync(path).sort()) visit(join(path, name));
  }
  visit(root);
  return hash.digest("hex");
}

function fail() { throw new Error("secret synthetic-credential /private/state"); }

test("admin grammar rejects ambient paths, authority flags and destructive variants without diagnostics leaks", async t => {
  const { first, anchor, actions } = fixture(t);
  await administer(["install"], first);
  const before = snapshot(anchor);
  const previous = [...actions];
  for (const args of [[], ["install", "--root=/tmp"], ["start", "--dry-run"], ["upgrade", "--dry-run", "extra"],
    ["uninstall", "--purge"], ["approve"], ["status", "synthetic-credential"]]) {
    const lines = [];
    assert.equal(await runAdmin(args, first, line => lines.push(line)), 1);
    assert.deepEqual(lines, ["Service administration refused."]);
    assert.equal(snapshot(anchor), before);
    assert.deepEqual(actions, previous);
  }
  assert.equal((await administer(["uninstall"], first)).status, "removed-state-retained");
  const lines = [];
  assert.equal(await runAdmin(["verify"], { store: { current: fail } }, line => lines.push(line)), 1);
  assert.deepEqual(lines, ["Service administration refused."]);
});

test("preflight and dry runs do not change destination contents, metadata or accounts", async t => {
  const { first, second, anchor, actions } = fixture(t);
  const before = snapshot(anchor);
  assert.equal((await administer(["preflight"], first)).status, "ready");
  assert.equal((await administer(["install", "--dry-run"], first)).dryRun, true);
  assert.equal(snapshot(anchor), before);
  assert.deepEqual(actions, []);
  await administer(["install"], first);
  const installed = snapshot(anchor);
  const prior = [...actions];
  assert.equal((await administer(["upgrade", "--dry-run"], second)).status, "ready");
  assert.equal(snapshot(anchor), installed);
  assert.deepEqual(actions, prior);
});

test("refuse account name, role, UID, GID, login and ownership collisions before provisioning", async t => {
  const { first, account, platform, actions, anchor } = fixture(t);
  for (const change of [{ uid: 0 }, { gid: 0 }, { name: "desktop" }, { dedicated: false },
    { installationId: "foreign" }, { nonLogin: false }]) {
    platform.account = { ...account, ...change };
    await assert.rejects(administer(["install"], first));
    await assert.rejects(administer(["install", "--dry-run"], first));
    assert.deepEqual(readdirSync(anchor), []);
  }
  assert.deepEqual(actions, []);
});

test("unsafe ancestors, symlinks and occupied locks block installation", async t => {
  const { first, anchor, paths, actions } = fixture(t);
  const lock = join(anchor, ".admin-lock");
  mkdirSync(lock);
  await assert.rejects(administer(["install"], first));
  assert.ok(existsSync(lock));
  rmSync(lock, { recursive: true });
  mkdirSync(dirname(paths.generations), { recursive: true, mode: 0o700 });
  chmodSync(dirname(paths.generations), 0o777);
  await assert.rejects(administer(["install"], first));
  chmodSync(dirname(paths.generations), 0o700);
  symlinkSync(first.source, paths.generations);
  await assert.rejects(administer(["install", "--dry-run"], first));
  await assert.rejects(administer(["install"], first));
  assert.deepEqual(actions, []);
});

test("tampered release and incorrect external digest never select code", async t => {
  const { first, actions, paths } = fixture(t);
  await assert.rejects(administer(["install"], { ...first, release: { ...first.release, manifestSha256: "0".repeat(64) } }));
  writeFileSync(join(first.source, "manifest.ed25519.sig"), Buffer.alloc(64));
  await assert.rejects(administer(["install"], first));
  assert.equal(existsSync(paths.configuration), false);
  assert.deepEqual(actions, []);
});

test("repeat install, upgrade and removal preserve identity, account and private database", async t => {
  const { first, second, paths, platform, actions } = fixture(t);
  assert.equal((await administer(["status"], first)).status, "absent");
  await assert.rejects(administer(["upgrade"], first));
  await administer(["install"], first);
  await administer(["install"], first);
  assert.deepEqual(actions, ["provision", "initialize", "register"]);
  const retained = snapshot(paths.state);
  const account = platform.account;
  assert.equal((await administer(["verify"], first)).status, "verified");
  await assert.rejects(administer(["install"], second));
  await administer(["upgrade"], second);
  await administer(["upgrade"], second);
  assert.equal(JSON.parse(readFileSync(paths.configuration)).generation, "two");
  assert.deepEqual(readdirSync(paths.generations), ["two"]);
  assert.equal((await administer(["uninstall"], second)).status, "removed-state-retained");
  assert.equal((await administer(["uninstall"], second)).status, "absent");
  assert.equal(existsSync(paths.configuration), false);
  assert.deepEqual(readdirSync(paths.generations), []);
  assert.equal(platform.account, account);
  assert.equal(snapshot(paths.state), retained);
  await administer(["install"], second);
  assert.equal(snapshot(paths.state), retained);
  assert.equal(actions.filter(action => action === "initialize").length, 1);
});

test("interrupted provisioning and registration resume without reinitializing", async t => {
  const { first, platform, actions, paths } = fixture(t);
  const { initialize, register } = platform;
  platform.initialize = fail;
  await assert.rejects(administer(["install"], first));
  assert.equal(existsSync(paths.configuration), false);
  platform.initialize = initialize;
  platform.register = fail;
  await assert.rejects(administer(["install"], first));
  const retained = snapshot(paths.state);
  platform.register = register;
  await administer(["install"], first);
  assert.equal(snapshot(paths.state), retained);
  assert.deepEqual(actions, ["provision", "initialize", "register"]);
});

test("failed selection preserves prior bytes, blocks unsafe start and checks the staged retry", async t => {
  const { first, second, paths } = fixture(t);
  await administer(["install"], first);
  const before = readFileSync(paths.configuration);
  await assert.rejects(administer(["upgrade"], { ...second, store: { ...second.store, select: fail } }));
  assert.deepEqual(readFileSync(paths.configuration), before);
  assert.equal((await administer(["status"], first)).status, "upgrade-incomplete");
  for (const cmd of ["start", "restart", "uninstall", "upgrade"]) await assert.rejects(administer([cmd], first));
  const bad = join(paths.generations, "two", "unexpected");
  writeFileSync(bad, "extra");
  await assert.rejects(administer(["upgrade"], second));
  assert.deepEqual(readFileSync(paths.configuration), before);
  rmSync(bad);
  await administer(["upgrade"], second);
  assert.equal((await administer(["verify"], second)).status, "verified");
});

test("damaged state or active code cannot be silently replaced", async t => {
  const { first, second, paths } = fixture(t);
  await administer(["install"], first);
  const extra = join(paths.generations, "one", "unexpected");
  writeFileSync(extra, "unowned");
  for (const cmd of ["verify", "start", "upgrade", "uninstall"]) await assert.rejects(administer([cmd], second));
  assert.ok(existsSync(extra));
  rmSync(extra);
  rmSync(paths.database);
  for (const cmd of ["verify", "install", "upgrade"]) await assert.rejects(administer([cmd], first));
  assert.equal(existsSync(paths.database), false);
});

test("offline schema migration is explicit and dry run leaves old catalog unchanged", async t => {
  const { first, second, paths, actions } = fixture(t, 34111, "debian13", "x64");
  await administer(["install"], first);
  const db = new DatabaseSync(paths.database);
  db.exec("DROP INDEX expertise_drafts_staged; PRAGMA user_version=1");
  db.close();
  const before = snapshot(paths.state);
  await assert.rejects(administer(["start"], first));
  await administer(["upgrade", "--dry-run"], second);
  assert.equal(snapshot(paths.state), before);
  await assert.rejects(administer(["upgrade"], { ...second, store: { ...second.store, select: fail } }));
  await assert.rejects(administer(["start"], first));
  await administer(["upgrade"], second);
  assert.equal(actions.filter(action => action === "migrate").length, 1);
  assert.equal((await administer(["verify"], second)).status, "verified");
});

test("start, restart, running upgrade, stop and uninstall use the supervisor interface", async t => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { first, second, actions } = fixture(t, listener.address().port);
  listener.close();
  await once(listener, "close");
  await administer(["install"], first);
  await administer(["start"], first);
  await administer(["start"], first);
  await administer(["restart"], first);
  const start = second.platform.start;
  second.platform.start = fail;
  await assert.rejects(administer(["upgrade"], second));
  assert.equal((await administer(["status"], second)).status, "upgrade-incomplete");
  second.platform.start = start;
  assert.equal((await administer(["upgrade"], second)).status, "running");
  assert.equal((await administer(["status"], second)).status, "running");
  await administer(["stop"], second);
  await administer(["stop"], second);
  await administer(["start"], second);
  await administer(["uninstall"], second);
  assert.deepEqual(actions.slice(3), ["start", "stop", "start", "stop", "start", "stop", "start", "stop", "unregister"]);
});

test("interrupted uninstall resumes only with the retained selection and no supervisor", async t => {
  const { first, paths, platform } = fixture(t, 34111, "debian13", "arm64");
  await administer(["install"], first);
  const retained = snapshot(paths.state);
  platform.unregister();
  renameSync(paths.configuration, paths.configuration + ".removing");
  assert.equal((await administer(["status"], first)).status, "removal-incomplete");
  await assert.rejects(administer(["install"], first));
  await administer(["uninstall"], first);
  assert.equal(snapshot(paths.state), retained);
  assert.deepEqual(readdirSync(paths.generations), []);
  assert.equal((await administer(["status"], first)).status, "absent");
});

test("trusted command emits only public status and redacts provider errors", async t => {
  const { first } = fixture(t);
  const lines = [];
  const write = text => lines.push(text);
  assert.equal(await runAdmin(["install", "--dry-run"], first, write), 0);
  first.platform.provision = fail;
  assert.equal(await runAdmin(["install"], first, write), 1);
  assert.deepEqual(lines, [JSON.stringify({ command: "install", status: "ready", dryRun: true }),
    "Service administration refused."]);
});

test("retained schema one needs an explicit offline upgrade with an owned identity", async t => {
  const { first, second, paths, actions } = fixture(t);
  await assert.rejects(administer(["upgrade"], first));
  await administer(["install"], first);
  const db = new DatabaseSync(paths.database);
  db.exec("DROP INDEX expertise_drafts_staged; PRAGMA user_version=1");
  db.close();
  await administer(["uninstall"], first);
  await assert.rejects(administer(["install"], second));
  const before = snapshot(paths.state);
  await administer(["upgrade", "--dry-run"], second);
  assert.equal(snapshot(paths.state), before);
  assert.equal((await administer(["upgrade"], second)).status, "stopped");
  assert.equal(actions.filter(a => a === "migrate").length, 1);
  await administer(["verify"], second);
});

test("expired TLS blocks startup but permits authenticated offline removal", async t => {
  const { first } = fixture(t);
  await administer(["install"], first);
  const future = Date.now() + 100 * 365 * 86400000;
  t.mock.method(Date, "now", () => future);
  await assert.rejects(administer(["start"], first));
  assert.equal((await administer(["stop"], first)).status, "stopped");
  assert.equal((await administer(["uninstall"], first)).status, "removed-state-retained");
});

test("an exact upgrade retry can reconcile an enabled, unloaded job after failed startup", async t => {
  const { first, second, platform } = fixture(t, 34219, "macos", "arm64");
  await administer(["install"], first);
  platform.ready = () => true;
  platform.supervisor = "running";
  platform.stop = () => { platform.supervisor = "stopped"; };
  platform.start = () => { platform.supervisor = "enabled-unloaded"; throw new Error(); };
  await assert.rejects(administer(["upgrade"], second));
  assert.equal(platform.supervisor, "enabled-unloaded");
  await assert.rejects(administer(["upgrade"], first));
  await assert.rejects(administer(["upgrade", "--dry-run"], second));
  assert.equal(platform.supervisor, "enabled-unloaded");
  platform.start = () => { platform.supervisor = "running"; };
  assert.equal((await administer(["upgrade"], second)).status, "running");
});

test("a running PID cannot finalize upgrade or retry until readiness succeeds", async t => {
  const { first, second, platform, paths } = fixture(t);
  await administer(["install"], first);
  platform.start = () => { platform.supervisor = "running"; };
  platform.stop = () => { platform.supervisor = "stopped"; };
  platform.ready = () => false;
  for (const action of ["start", "start", "restart", "verify"]) await assert.rejects(administer([action], first));
  for (let i = 0; i < 2; i++) {
    await assert.rejects(administer(["upgrade"], second));
    assert.equal((await administer(["status"], second)).status, "upgrade-incomplete");
    assert.ok(existsSync(join(paths.generations, "one")));
    assert.ok(existsSync(paths.configuration + ".upgrade"));
  }
  platform.ready = () => { platform.supervisor = "stopped"; return true; };
  await assert.rejects(administer(["upgrade"], second));
  assert.ok(existsSync(join(paths.generations, "one")));
  platform.ready = selected => selected.generation === "two";
  assert.equal((await administer(["upgrade"], second)).status, "running");
  assert.ok(!existsSync(join(paths.generations, "one")));
  assert.ok(!existsSync(paths.configuration + ".upgrade"));
});

test("a failed readiness check after migration preserves the upgrade and blocks old startup", async t => {
  const { first, second, platform, paths, actions } = fixture(t, 34111, "debian13", "arm64");
  await administer(["install"], first);
  const db = new DatabaseSync(paths.database);
  db.exec("DROP INDEX expertise_drafts_staged; PRAGMA user_version=1");
  db.close();
  // Model the old daemon holding its schema until the upgrade stops it.
  const inspect = platform.inspect.bind(platform);
  platform.inspect = (...args) => platform.supervisor === "running"
    ? { account: platform.account, supervisor: "running", state: "ready" } : inspect(...args);
  platform.supervisor = "running";
  platform.stop = () => { platform.supervisor = "stopped"; };
  platform.start = () => { platform.supervisor = "running"; };
  platform.ready = () => false;
  await assert.rejects(administer(["upgrade"], second));
  assert.equal(actions.filter(action => action === "migrate").length, 1);
  assert.equal((await administer(["status"], second)).status, "upgrade-incomplete");
  assert.equal(JSON.parse(readFileSync(paths.configuration)).generation, "two");
  assert.ok(existsSync(join(paths.generations, "one")));
  await assert.rejects(administer(["start"], first));
  platform.ready = () => true;
  assert.equal((await administer(["upgrade"], second)).status, "running");
  assert.equal(actions.filter(action => action === "migrate").length, 1);
});

function upgradeFixture(t, desiredState) {
  const fx = fixture(t, 34111, "debian13", "arm64");
  const { first, second, platform } = fx;
  const upgradeIntent = { installationId: first.reservation.installationId, desiredState };
  const context = { ...second, priorRelease: first.release, upgradeIntent };
  platform.start = () => { platform.supervisor = "running"; };
  platform.stop = () => { platform.supervisor = "stopped"; };
  platform.ready = () => true;
  return { ...fx, context };
}

for (const desired of ["running", "stopped"]) {
  test("verifier restores " + desired + " after local cleanup and a failed final commit", async t => {
    const { first, context, paths, platform } = upgradeFixture(t, desired);
    await administer(["install"], first);
    platform.supervisor = desired;
    const plan = await administer(["upgrade", "--dry-run"], { ...context, upgradeIntent: null });
    assert.equal(plan.desiredState, desired);
    await administer(["upgrade"], { ...context, beginning: true });
    assert.equal(existsSync(paths.configuration + ".upgrade"), false);
    assert.equal(existsSync(join(paths.generations, "one")), false);
    for (const state of ["failed", "auto-restart", "disabled-running", "enabled-unloaded", "stopped"]) {
      platform.supervisor = state;
      assert.equal((await administer(["upgrade"], context)).status, desired);
    }
    platform.supervisor = "running";
    for (let i = 0; i < 2; i++) assert.equal((await administer(["stop"], context)).status, "stopped");
    assert.equal((await administer(["upgrade"], context)).status, desired);
    mkdirSync(join(paths.generations, ".retiring-one"));
    await assert.rejects(administer(["upgrade"], context));
  });
}

test("preflight drift, contradictory markers and mismatched bindings fail closed", async t => {
  const { first, context, paths, platform } = upgradeFixture(t, "running");
  await administer(["install"], first);
  const before = snapshot(paths.generations);
  await assert.rejects(administer(["upgrade"], { ...context, beginning: true }));
  assert.equal(snapshot(paths.generations), before);
  platform.supervisor = "running";
  // Stop before the local marker exists. Retry still remembers running.
  await administer(["stop"], context);
  platform.ready = () => false;
  await assert.rejects(administer(["upgrade"], context));
  const bytes = readFileSync(paths.configuration + ".upgrade");
  assert.equal(JSON.parse(bytes).resume, true);
  for (const change of [
    { upgradeIntent: null },
    { upgradeIntent: { ...context.upgradeIntent, desiredState: "stopped" } },
    { upgradeIntent: { ...context.upgradeIntent, installationId: "wrong" } },
    { priorRelease: { ...first.release, manifestSha256: "a".repeat(64) } },
  ]) {
    await assert.rejects(administer(["upgrade"], { ...context, ...change }));
    await assert.rejects(administer(["stop"], { ...context, ...change }));
  }
  platform.supervisor = "auto-restart";
  await administer(["stop"], context);
  assert.deepEqual(readFileSync(paths.configuration + ".upgrade"), bytes);
  assert.equal(platform.supervisor, "stopped");
  platform.ready = () => true;
  assert.equal((await administer(["upgrade"], context)).status, "running");
});

test("a loaded macOS job permits only verified stop before explicit version 2 retry", async t => {
  const { first, second, platform, paths } = fixture(t, 34219, "macos", "arm64");
  await administer(["install"], first);
  let stops = 0;
  platform.stop = () => { stops++; platform.supervisor = "stopped"; };
  platform.supervisor = "loaded";
  const unverified = { ...first, bootstrap: { verify: () => false } };
  await assert.rejects(administer(["stop"], unverified));
  for (const op of ["start", "verify", "status", "restart", "uninstall"]) {
    await assert.rejects(administer([op], first));
  }
  assert.equal(stops, 0);
  // A successful command with a still-loaded job does not prove shutdown.
  const ineffective = { ...platform, stop() {} };
  await assert.rejects(administer(["stop"], { ...first, platform: ineffective }));
  assert.equal((await administer(["stop"], first)).status, "stopped");
  assert.equal(stops, 1);

  const upgradeIntent = { installationId: first.reservation.installationId, desiredState: "running" };
  const context = { ...second, priorRelease: first.release, upgradeIntent };
  platform.start = () => { platform.supervisor = "loaded"; };
  await assert.rejects(administer(["upgrade"], context));
  const marker = readFileSync(paths.configuration + ".upgrade");
  assert.equal(JSON.parse(marker).resume, true);
  await assert.rejects(administer(["upgrade"], context));
  assert.equal(stops, 1);
  assert.equal((await administer(["stop"], context)).status, "stopped");
  assert.equal((await administer(["stop"], context)).status, "stopped");
  assert.equal(stops, 2);
  assert.deepEqual(readFileSync(paths.configuration + ".upgrade"), marker);
  platform.start = () => { platform.supervisor = "running"; };
  platform.ready = () => false;
  await assert.rejects(administer(["upgrade"], context));
  assert.deepEqual(readFileSync(paths.configuration + ".upgrade"), marker);
  platform.ready = () => true;
  assert.equal((await administer(["upgrade"], context)).status, "running");
  assert.equal(existsSync(paths.configuration + ".upgrade"), false);
});

for (const target of ["macos", "debian13"]) {
  test(target + " stop confirms shutdown with a leftover SQLite journal and preserves private state", async t => {
    const { first, second, platform, paths } = fixture(t, 34219, target, "arm64");
    await administer(["install"], first);
    platform.supervisor = target === "macos" ? "loaded" : "running";
    let stops = 0;
    let evidence;
    platform.stop = () => {
      stops++;
      platform.supervisor = "stopped";
      writeFileSync(paths.database + "-journal", "synthetic rollback journal", { flag: "wx", mode: 0o600 });
      evidence = snapshot(paths.state);
    };
    for (let i = 0; i < 2; i++) {
      assert.equal((await administer(["stop"], first)).status, "stopped");
      assert.equal(platform.supervisor, "stopped");
      assert.equal(snapshot(paths.state), evidence);
    }
    assert.equal(stops, 1);
    for (const op of ["status", "verify", "start", "restart", "upgrade", "uninstall"]) {
      await assert.rejects(administer([op], op === "upgrade" ? second : first));
    }
    assert.equal(snapshot(paths.state), evidence);
    assert.ok(existsSync(paths.configuration));
    await assert.rejects(administer(["stop"], { ...first, bootstrap: { verify: () => false } }));
    platform.account = null;
    await assert.rejects(administer(["stop"], first));
  });
}

test("a journal blocks upgrade recovery without blocking stop or losing pending intent", async t => {
  const { first, context, platform, paths } = upgradeFixture(t, "running");
  await administer(["install"], first);
  platform.ready = () => false;
  await assert.rejects(administer(["upgrade"], context));
  const marker = readFileSync(paths.configuration + ".upgrade");
  assert.equal(JSON.parse(marker).resume, true);
  writeFileSync(paths.database + "-journal", "synthetic rollback journal", { flag: "wx", mode: 0o600 });
  const evidence = snapshot(paths.state);
  platform.supervisor = "auto-restart";
  assert.equal((await administer(["stop"], context)).status, "stopped");
  assert.equal((await administer(["stop"], context)).status, "stopped");
  await assert.rejects(administer(["upgrade"], context));
  assert.deepEqual(readFileSync(paths.configuration + ".upgrade"), marker);
  assert.equal(snapshot(paths.state), evidence);
});

test("restart still inspects private state after its internal stop", async t => {
  const { first, platform, paths } = fixture(t);
  await administer(["install"], first);
  platform.supervisor = "running";
  const journal = paths.database + "-journal";
  platform.stop = () => {
    platform.supervisor = "stopped";
    writeFileSync(journal, "synthetic rollback journal", { flag: "wx", mode: 0o600 });
  };
  let starts = 0;
  platform.start = () => { starts++; platform.supervisor = "running"; };
  await assert.rejects(administer(["restart"], first));
  assert.equal(starts, 0);
  assert.equal((await administer(["stop"], first)).status, "stopped");
  assert.equal(readFileSync(journal, "utf8"), "synthetic rollback journal");
});
