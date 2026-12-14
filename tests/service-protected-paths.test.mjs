import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertProtectedMetadata, readProtectedMetadata, verifyProtectedDirectory,
} from "../service/protected-paths.mjs";

function fixture(t) {
  const anchor = mkdtempSync(join(realpathSync(tmpdir()), "service-protection-"));
  t.after(() => rmSync(anchor, { recursive: true, force: true }));
  const dir = join(anchor, "config");
  mkdirSync(dir, { mode: 0o700 });
  const path = join(dir, "service.json");
  writeFileSync(path, "synthetic", { mode: 0o600 });
  const policy = { anchor, installerUid: process.getuid(), inspectAcl: () => true };
  return { anchor, dir, path, policy };
}

function inspectTestAcl(fd, { ancestor }) {
  const helper = fileURLToPath(new URL("./service-test-acl.py", import.meta.url));
  execFileSync(process.env.EXPERTISE_TEST_PYTHON || "python3", ["-I", helper, String(ancestor)],
    { stdio: ["ignore", "ignore", "ignore", fd] });
  return true;
}

test("reads bounded bytes and checks ACLs on each opened descriptor", (t) => {
  const { path, policy } = fixture(t);
  const inspected = [];
  policy.inspectAcl = (fd, options) => {
    inspected.push([fstatSync(fd).isDirectory(), options.ancestor]);
    return inspectTestAcl(fd, options);
  };
  assert.equal(readProtectedMetadata(path, policy, 9).toString(), "synthetic");
  assert.deepEqual(inspected, [[true, true], [true, true], [false, false]]);
  assert.throws(() => readProtectedMetadata(path, policy, 8), /unavailable/);
});

test("missing, inconclusive or failing ACL inspection denies the read", (t) => {
  const { path, policy } = fixture(t);
  for (const inspectAcl of [undefined, () => false, () => undefined, () => Promise.resolve(true),
    () => { throw new Error("synthetic secret"); }]) {
    assert.throws(() => readProtectedMetadata(path, { ...policy, inspectAcl }, 32),
      { message: "Protected filesystem object unavailable." });
  }
  for (const denied of [0, 1, 2]) {
    let count = 0;
    policy.inspectAcl = () => count++ !== denied;
    assert.throws(() => readProtectedMetadata(path, policy, 32));
  }
});

test("macOS rejects an actual extended ACL despite owner-only mode",
  { skip: process.platform !== "darwin" }, (t) => {
    const { path, policy } = fixture(t);
    policy.inspectAcl = inspectTestAcl;
    execFileSync("/bin/chmod", ["+a", "user:" + userInfo().username + " allow read", path]);
    assert.equal(lstatSync(path).mode & 0o777, 0o600);
    assert.throws(() => readProtectedMetadata(path, policy, 32), /unavailable/);
  });

test("rejects writable ancestors, writable files, special modes and unexpected owners", (t) => {
  const { anchor, dir, path, policy } = fixture(t);
  for (const name of [anchor, dir, path]) {
    const original = lstatSync(name).mode & 0o777;
    for (const flag of [0o002, 0o020, 0o1000]) {
      chmodSync(name, original | flag);
      assert.throws(() => readProtectedMetadata(path, policy, 32));
      chmodSync(name, original);
    }
  }
  assert.throws(() => readProtectedMetadata(path, { ...policy, installerUid: process.getuid() + 1 }, 32));
  for (const serviceUid of [process.getuid(), process.getuid() + 1]) {
    assert.throws(() => verifyProtectedDirectory(dir, { ...policy, privateRoot: dir, serviceUid }));
  }
});

test("service state requires exact private modes and the service owner", (t) => {
  const { dir, path } = fixture(t);
  for (const [name, directory, mode] of [[dir, true, 0o700], [path, false, 0o600]]) {
    const expected = { directory, privateObject: true, uid: process.getuid() };
    chmodSync(name, mode);
    assertProtectedMetadata(lstatSync(name, { bigint: true }), expected);
    for (const invalid of [mode | 0o040, mode | 0o004, mode & ~0o200]) {
      chmodSync(name, invalid);
      assert.throws(() => assertProtectedMetadata(lstatSync(name, { bigint: true }), expected));
      chmodSync(name, mode);
    }
  }
});

test("aliases, special files, invalid paths and directory substitution fail closed", (t) => {
  const { anchor, path, dir, policy } = fixture(t);
  symlinkSync(dir, join(anchor, "alias"));
  symlinkSync(path, join(anchor, "link"));
  const fifo = join(anchor, "fifo");
  execFileSync("mkfifo", [fifo]);
  for (const name of [dir, fifo, join(anchor, "alias/service.json"), join(anchor, "link"),
    anchor + "/config/../config/service.json", dir + "//service.json", path + "/", "relative",
    path + "\0", anchor + "-outside", join(anchor, "missing")]) {
    assert.throws(() => readProtectedMetadata(name, policy, 32), /unavailable/);
  }
  assert.throws(() => verifyProtectedDirectory(path, policy));
  linkSync(path, join(anchor, "hardlink"));
  assert.throws(() => readProtectedMetadata(path, policy, 32));
});

test("substitution during inspection rejects changed files and directories and closes descriptors", (t) => {
  for (const change of ["file", "parent", "content", "permissions"]) {
    const { path, dir, policy } = fixture(t);
    const handles = [];
    policy.inspectAcl = (fd) => {
      handles.push(fd);
      if (fstatSync(fd).isFile()) {
        if (change === "parent") {
          renameSync(dir, dir + "-old");
          mkdirSync(dir);
          writeFileSync(path, "replaced");
        } else if (change === "file") {
          renameSync(path, path + "-old");
          writeFileSync(path, "replaced");
        } else if (change === "content") writeFileSync(path, "longer synthetic");
        else chmodSync(path, 0o666);
      }
      return true;
    };
    assert.throws(() => readProtectedMetadata(path, policy, 64), /unavailable/);
    assert.equal(handles.length, 3);
    for (const fd of handles) assert.throws(() => fstatSync(fd), { code: "EBADF" });
  }
});

test("macOS denies an ancestor ACL granting file creation",
  { skip: process.platform !== "darwin" }, (t) => {
    const { path, dir, policy } = fixture(t);
    policy.inspectAcl = inspectTestAcl;
    assert.equal(readProtectedMetadata(path, policy, 9).toString(), "synthetic");
    execFileSync("/bin/chmod", ["+a", "user:" + userInfo().username + " allow add_file", dir]);
    assert.equal(lstatSync(dir).mode & 0o777, 0o700);
    assert.throws(() => readProtectedMetadata(path, policy, 9), /unavailable/);
  });
