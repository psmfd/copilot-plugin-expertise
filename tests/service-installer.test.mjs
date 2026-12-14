import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { platformLayout } from "../service/platform-layout.mjs";
import { readServiceIdentity } from "../service/lifecycle.mjs";
import { administer } from "../scripts/service-admin.mjs";
import { accountProvider, directoryStatus } from "../scripts/service-directory.mjs";
import { runInstalledAdmin } from "../scripts/service-installer.mjs";
import { installedStore } from "../scripts/service-installed-store.mjs";
import { descriptorAcl, initializePrivateTree } from "../scripts/service-state-worker.mjs";
import { observeSupervisor } from "../scripts/service-supervisor.mjs";
import { fixture } from "./service-admin-fixture.mjs";

const reservation = { installationId: "00000000-0000-4000-8000-000000000001", serviceUid: 812, serviceGid: 813 };
const mac = platformLayout("macos", "arm64");
const linux = platformLayout("debian13", "x64");
const local = {
  passwd: "root 0\n_copilotexpertise 812\n", group: "wheel 0\n_copilotexpertise 813\n",
  primary: "root 0\n_copilotexpertise 813\n",
};

test("local and effective directories must agree on all four identifiers and exclusive primary group", () => {
  assert.equal(directoryStatus(mac, reservation, "present", key => local[key]), "present");
  const deb = { passwd: "root:x:0:0::/root:/bin/sh\ncopilot-expertise:x:812:813::/nonexistent:/usr/sbin/nologin\n",
    group: "root:x:0:\ncopilot-expertise:x:813:\n" };
  assert.equal(directoryStatus(linux, reservation, "present", key => deb[key]), "present");
  assert.equal(directoryStatus(linux, reservation, "free", key => deb[key].split("\n")[0] + "\n"), "free");
  for (const changed of [{ passwd: "" }, { passwd: "root 0\n" }, { group: "different 813\n" },
    { passwd: local.passwd + "duplicate 812\n" }, { primary: local.primary + "desktop 813\n" }]) {
    assert.throws(() => directoryStatus(mac, reservation, "present", key => ({ ...local, ...changed })[key]));
  }
  assert.throws(() => directoryStatus(mac, reservation, "free", key => local[key]));
  assert.throws(() => directoryStatus(linux, reservation, "unknown", key => deb[key]));
});

test("an existing directory account requires an exact installer receipt", () => {
  let record = null;
  const account = accountProvider(mac, reservation, { read: () => record }, () => "present",
    (_, args) => local[args[2] === "/Groups" ? "group" : args[3] === "UniqueID" ? "passwd" : "primary"]);
  assert.throws(account.lookup);
  const receipt = { installationId: reservation.installationId, account: mac.account, uid: 812, gid: 813 };
  record = Buffer.from(JSON.stringify({ ...receipt, gid: 814 }));
  assert.throws(account.lookup);
  record = Buffer.from(JSON.stringify(receipt));
  assert.equal(account.lookup().dedicated, true);
  assert.throws(account.provision);
});

test("supervisor observations reject missing evidence, foreign paths and unowned running jobs", () => {
  const ok = stdout => ({ status: 0, stdout, stderr: "" });
  const label = "io.github.psmfd.copilot-expertise";
  const disabled = (_, args) => args[0] === "print" ?
    { status: 113, stderr: 'Could not find service "' + label + '" in domain for system' } :
    ok('disabled services = {\n "' + label + '" => disabled\n}');
  assert.equal(observeSupervisor(mac, true, disabled), "stopped");
  assert.equal(observeSupervisor(mac, false, disabled), "absent");
  const running = () => ok("path = " + mac.supervisor + "\nstate = running\npid = 340\n");
  assert.equal(observeSupervisor(mac, true, running), "running");
  assert.throws(() => observeSupervisor(mac, false, running));
  assert.throws(() => observeSupervisor(mac, true, () => ({ status: 1 })));
  const status = "LoadState=loaded\nActiveState=active\nSubState=running\nMainPID=34\nUnitFileState=enabled\nFragmentPath=" +
    linux.supervisor;
  assert.equal(observeSupervisor(linux, true, () => ok(status)), "running");
  for (const value of ["", status.replace("=34", "=0"), status.replace(linux.supervisor, "/tmp/foreign")]) {
    assert.throws(() => observeSupervisor(linux, true, () => ok(value)));
  }
});

test("production entry refuses a checkout and never asks it for release authority", async () => {
  let calls = 0;
  const messages = [];
  assert.equal(await runInstalledAdmin(["install"], { target: "macos", arch: "arm64", reservation,
    releaseFor() { calls++; } }, line => messages.push(line)), 1);
  assert.equal(calls, 0);
  assert.deepEqual(messages, ["Service administration refused."]);
});

test("native descriptor inspector accepts a safe file and refuses ACL grants or unprivileged maintenance", t => {
  const { anchor } = fixture(t);
  const program = join(anchor, "platform");
  execFileSync("/usr/bin/cc", ["-std=gnu11", "-D_GNU_SOURCE", "-Wall", "-Wextra", "-Werror",
    '-DOPERATOR_GENERATION="probe"', "integrations/native/platform.c", "-o", program]);
  const name = join(anchor, "record");
  writeFileSync(name, "synthetic");
  const fd = openSync(name, "r");
  try {
    const inspect = descriptorAcl(program);
    assert.equal(inspect(fd, { ancestor: false }), true);
    if (process.platform === "darwin") {
      execFileSync("/bin/chmod", ["+a", "user:" + userInfo().username + " allow read", name]);
      assert.equal(inspect(fd, { ancestor: false }), false);
    }
  } finally { closeSync(fd); }
  assert.notEqual(process.getuid(), 0);
  for (const operation of ["prepare", "lock", "initialize", "migrate", "lookup"]) {
    const result = spawnSync(program, [operation], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), "Protected service operation refused.");
  }
});

// Fail after publication so a retry must recognize the committed bytes.
function transaction(t, target) {
  const fx = fixture(t, 34219, target, "arm64");
  const files = new Map();
  const selected = "service-config.json";
  const retired = new Set();
  let locked = false;
  const records = {
    lock() { assert.equal(locked, false); locked = true; },
    unlock() { assert.equal(locked, true); locked = false; },
    read: key => files.get(key) ?? null,
    change(key, old, next) {
      assert.ok(locked);
      assert.deepEqual(this.read(key), old);
      if (next) files.set(key, next);
      else files.delete(key);
      if (this.interrupt === key) throw new Error("synthetic interruption");
    },
    withdraw(old) {
      assert.ok(locked);
      assert.deepEqual(this.read(selected), old);
      files.delete(selected);
      files.set(selected + ".removing", old);
      if (this.interrupt === "withdraw") throw new Error("synthetic interruption");
    },
  };
  for (const context of [fx.first, fx.second]) {
    const { verify, preflight, stage } = context.store;
    context.store = installedStore(records, { verify, preflight, stage,
      retire(layout, record) {
        assert.ok(locked);
        assert.notEqual(JSON.parse(records.read(selected) ?? "null")?.generation, record.generation);
        verify(layout, record);
        retired.add(record.generation);
      } });
  }
  return { ...fx, records, files, retired };
}

for (const target of ["macos", "debian13"]) {
  test(target + " retries upgrade after selection and uninstall after withdrawal without discarding state", async t => {
    const { first, second, paths, records, files, retired, anchor, layout } = transaction(t, target);
    await administer(["install", "--dry-run"], first);
    assert.equal(files.size, 0);
    await administer(["install"], first);
    assert.equal(existsSync(join(anchor, layout.runtime, "identity")), target === "macos");
    records.interrupt = "service-config.json";
    await assert.rejects(administer(["upgrade"], second));
    assert.equal((await administer(["status"], second)).status, "upgrade-incomplete");
    await assert.rejects(administer(["start"], first));
    assert.equal(retired.size, 0);
    records.interrupt = null;
    await administer(["upgrade"], second);
    assert.deepEqual([...retired], ["one"]);
    records.interrupt = "withdraw";
    await assert.rejects(administer(["uninstall"], second));
    assert.equal((await administer(["status"], second)).status, "removal-incomplete");
    assert.ok(existsSync(join(anchor, layout.supervisor)));
    await administer(["uninstall"], second);
    assert.equal(files.size, 0);
    assert.deepEqual([...retired], ["one", "two"]);
    assert.ok(existsSync(paths.database) && existsSync(paths.key));
  });
}

test("malformed recovery records and stale selections cannot authorize replacement", async t => {
  const { first, second, files, layout } = transaction(t, "macos");
  await administer(["install"], first);
  const key = "service-config.json";
  const previous = first.store.current();
  const next = { ...previous, ...second.release };
  files.set(key + ".upgrade", Buffer.from('{"resume":true}'));
  await assert.rejects(administer(["upgrade"], second));
  assert.throws(() => first.store.select(layout, next, previous));
  assert.deepEqual(first.store.current(), previous);
});

test("native publication preserves occupied destinations and withdraws exact selected bytes", t => {
  const { anchor } = fixture(t);
  const program = join(anchor, "publish");
  execFileSync("/usr/bin/cc", ["-std=gnu11", "-D_GNU_SOURCE", "-Wall", "-Wextra", "-Werror",
    "tests/service-publication-probe.c", "-o", program]);
  const publish = operation => spawnSync(program, [operation], { cwd: anchor }).status;
  const stage = join(anchor, "staged");
  const config = join(anchor, "service-config.json");
  writeFileSync(stage, "first");
  assert.equal(publish("create"), 0);
  writeFileSync(stage, "second");
  assert.equal(publish("create"), 1);
  assert.equal(readFileSync(config, "utf8"), "first");
  assert.equal(publish("replace"), 0);
  assert.equal(publish("withdraw"), 0);
  assert.equal(readFileSync(config + ".removing", "utf8"), "second");
  writeFileSync(stage, "third");
  assert.equal(publish("create"), 0);
  assert.equal(publish("withdraw"), 1);
  assert.equal(readFileSync(config, "utf8"), "third");
});

test("offline initialization issues a private localhost identity and refuses reinitialization", t => {
  const { anchor, paths } = fixture(t);
  mkdirSync(paths.state, { mode: 0o700, recursive: true });
  const policy = { anchor, installerUid: process.getuid(), serviceUid: process.getuid(), inspectAcl: () => true };
  const mask = process.umask(0o077);
  try {
    initializePrivateTree(paths, policy);
    const { tls } = readServiceIdentity(paths, policy, reservation.installationId);
    tls.key.fill(0);
    for (const file of [paths.key, paths.certificate]) assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.throws(() => initializePrivateTree(paths, policy));
  } finally { process.umask(mask); }
});
