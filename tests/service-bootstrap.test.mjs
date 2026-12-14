import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkGroupSymbols } from "../scripts/build-service-native.mjs";
import { administer } from "../scripts/service-admin.mjs";
import { assertProtectedMetadata } from "../service/protected-paths.mjs";
import { fixture } from "./service-admin-fixture.mjs";

test("macOS refuses missing trust and substituted source bytes before mutation", async t => {
  const { first, actions } = fixture(t);
  await assert.rejects(administer(["install"], { ...first, bootstrap: undefined }));
  first.filesForBootstrap.identity[0] ^= 1;
  for (const command of [["install"], ["preflight"], ["install", "--dry-run"]]) {
    await assert.rejects(administer(command, first));
  }
  assert.deepEqual(actions, []);
});

test("bootstrap binds reserved IDs and rejects mode changes and substituted installed members", async t => {
  const { first, second, anchor, layout, actions } = fixture(t);
  await administer(["install"], first);
  const root = join(anchor, layout.runtime);
  const binding = readFileSync(join(root, "identity.binding"));
  assert.equal(binding.length, 72);
  assert.equal(binding.readUInt32BE(), first.reservation.serviceUid);
  assert.equal(binding.readUInt32BE(4), first.reservation.serviceGid);
  const identity = join(root, "identity");
  for (const mode of [0o4555n, 0o2555n]) {
    assert.throws(() => assertProtectedMetadata({ uid: 0n, mode, nlink: 1n, isFile: () => true },
      { uid: 0, directory: false, privateObject: false }));
  }
  for (const mode of [0o755, 0o575]) {
    chmodSync(identity, mode);
    await assert.rejects(administer(["verify"], first));
  }
  chmodSync(identity, 0o555);
  for (const path of [identity, join(root, "launcher"), join(root, "identity.binding"), join(anchor, layout.supervisor)]) {
    const mode = [identity, join(root, "launcher")].includes(path) ? 0o555 : 0o444;
    const clean = readFileSync(path);
    chmodSync(path, 0o600);
    writeFileSync(path, "substitution");
    chmodSync(path, mode);
    for (const command of ["verify", "start", "restart", "uninstall", "upgrade"]) {
      await assert.rejects(administer([command], second));
    }
    chmodSync(path, 0o600);
    writeFileSync(path, clean);
    chmodSync(path, mode);
  }
  assert.deepEqual(actions, ["provision", "initialize", "register"]);
  await administer(["verify"], first);
});

test("partial bootstrap upgrades and removal resume only under their administration markers", async t => {
  const { first, second, paths, layout, anchor, destination } = fixture(t);
  const identity = join(anchor, layout.runtime, "identity");
  const change = destination.change;
  await administer(["install"], first);
  destination.change = (path, ...args) => {
    if (path === identity) throw new Error("interruption");
    change(path, ...args);
  };
  await assert.rejects(administer(["upgrade"], second));
  assert.equal((await administer(["status"], first)).status, "upgrade-incomplete");
  await assert.rejects(administer(["start"], first));
  assert.equal(readFileSync(identity, "utf8"), "identity-one");
  destination.change = change;
  await administer(["upgrade"], second);
  assert.equal(readFileSync(identity, "utf8"), "identity-two");
  destination.change = (path, ...args) => {
    if (path === identity) throw new Error("interruption");
    change(path, ...args);
  };
  await assert.rejects(administer(["uninstall"], second));
  assert.equal((await administer(["status"], second)).status, "removal-incomplete");
  destination.change = change;
  await administer(["uninstall"], second);
  assert.ok(!existsSync(identity) && !existsSync(join(anchor, layout.supervisor)));
  assert.ok(existsSync(paths.database) && existsSync(paths.key));
});

test("group import audit rejects extended, missing and ambiguous symbols", () => {
  checkGroupSymbols("_getgroups\n_setgroups");
  for (const symbols of ["", "_getgroups$DARWIN_EXTSN", "_getgroups\n_getgroups$DARWIN_EXTSN"]) {
    assert.throws(() => checkGroupSymbols(symbols));
  }
});

test("macOS helper rejects desktop execution, unsafe builds and simulated identity failures",
  { skip: process.platform !== "darwin" }, t => {
    const { anchor } = fixture(t);
    const output = join(anchor, "identity");
    const compile = (name, ...flags) => spawnSync("/usr/bin/cc",
      ["-std=gnu11", "-Wall", "-Wextra", "-Werror", ...flags, name, "-o", output], { encoding: "utf8" });
    const source = "integrations/native/identity.c";
    for (const flag of ["-D_DARWIN_C_SOURCE", "-D_DARWIN_UNLIMITED_GETGROUPS"]) {
      assert.match(compile(source, flag).stderr, /Require the standard getgroups/);
    }
    const refusal = args => {
      const result = spawnSync(output, args, { encoding: "utf8", timeout: 3000 });
      assert.equal(result.status, 1);
      assert.equal(result.stderr.trim(), "Protected service operation refused.");
      assert.equal(result.stdout, "");
    };
    assert.notEqual(process.getuid(), 0);
    assert.equal(compile(source).status, 0);
    refusal([]);
    refusal(["--alternate"]);
    assert.equal(compile("tests/service-identity-probe.c").status, 0);
    execFileSync(output, ["valid"]);
    for (const fault of ["missing", "name", "shell", "collision", "setgroups", "setgid", "setuid",
      "restore-uid", "restore-gid", "uid", "gid", "euid", "egid", "extra", "wrong-group"]) refusal([fault]);
  });

test("registration and start recheck the selected bootstrap after the last store verification", async t => {
  const { first, anchor, layout, actions } = fixture(t);
  const original = first.store.select;
  const identity = join(anchor, layout.runtime, "identity");
  const store = { ...first.store, select(...args) {
    original(...args);
    chmodSync(identity, 0o755);
  } };
  await assert.rejects(administer(["install"], { ...first, store }));
  assert.deepEqual(actions, ["provision", "initialize"]);
  chmodSync(identity, 0o555);
  await administer(["install"], first);
  let calls = 0;
  const duringStart = { ...first.store, verify(...args) {
    const value = first.store.verify(...args);
    if (++calls === 2) chmodSync(identity, 0o755);
    return value;
  } };
  await assert.rejects(administer(["start"], { ...first, store: duringStart }));
  assert.ok(!actions.includes("start"));
});
