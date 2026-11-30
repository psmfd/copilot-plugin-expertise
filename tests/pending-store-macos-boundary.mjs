// Run as the operator in a disposable macOS guest. No accounts or services are installed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, chownSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { candidate } from "./fixtures/expertise-candidates.mjs";

assert.equal(process.platform, "darwin");
assert.equal(process.geteuid(), 0, "Run as root in a disposable macOS guest.");
const workerUid = 12000;
const desktopUid = 12001;
for (const uid of [workerUid, desktopUid]) {
  assert.equal(spawnSync("/usr/bin/id", ["-un", String(uid)]).status, 1, "The numeric test UID must be unused.");
}
const root = mkdtempSync("/private/tmp/expertise-c3-boundary-");
const workerDirectory = join(root, "private");
const database = join(workerDirectory, "pending.sqlite3");

try {
  chmodSync(root, 0o755);
  mkdirSync(workerDirectory, { mode: 0o700 });
  chownSync(workerDirectory, workerUid, workerUid);
  for (const file of ["candidate-contract.mjs", "pending-database.mjs", "pending-store.mjs", "pending-store-macos-acl.py"]) {
    const destination = join(root, file);
    copyFileSync(new URL(`../extensions/expertise/${file}`, import.meta.url), destination);
    chmodSync(destination, 0o644);
  }
  const storeUrl = pathToFileURL(join(root, "pending-store.mjs")).href;
  const bytes = JSON.stringify({ idempotencyKey: "00000000-0000-4000-8000-000000000001", candidate });
  const verifiedPeer = { uid: desktopUid, sessionId: "session-1", invocationId: "child-1", agentId: "shell-expert" };
  const submit = `
    import { openPendingStore } from ${JSON.stringify(storeUrl)};
    const store = openPendingStore(process.argv[1]);
    try {
      const result = store.submit(Buffer.from(process.argv[2]), JSON.parse(process.argv[3]));
      console.log(JSON.stringify(result));
    } finally {
      store.close();
    }
  `;
  const args = ["--input-type=module", "-e", submit, workerDirectory, bytes, JSON.stringify(verifiedPeer)];
  const childOptions = { cwd: root, encoding: "utf8", env: { PATH: "/usr/bin:/bin" } };
  const asWorker = { ...childOptions, uid: workerUid, gid: workerUid };
  const asDesktop = { ...childOptions, uid: desktopUid, gid: desktopUid };
  const first = JSON.parse(execFileSync(process.execPath, args, asWorker));
  assert.equal(first.status, "pending");
  assert.equal(lstatSync(database).uid, workerUid);
  assert.equal(lstatSync(database).mode & 0o777, 0o600);
  const deniedIntake = spawnSync(process.execPath, args, asDesktop);
  assert.equal(deniedIntake.status, 1);
  assert.match(deniedIntake.stderr, /Pending expertise store is unavailable/);

  function withAcl(path, entry, check) {
    const mode = lstatSync(path).mode;
    execFileSync("/bin/chmod", ["+a", entry, path]);
    try {
      assert.equal(lstatSync(path).mode, mode, "ACL must leave POSIX mode unchanged.");
      check();
    } finally {
      execFileSync("/bin/chmod", ["-N", path]);
    }
  }

  function refusesQueueOpen() {
    const denied = spawnSync(process.execPath, args, asWorker);
    assert.equal(denied.status, 1, denied.stdout);
    assert.match(denied.stderr, /Pending expertise store is unavailable/);
  }

  // Ancestors may be traversable. Only the private subtree stores content.
  for (const entry of ["everyone allow list,search", "everyone deny delete"]) {
    withAcl(root, entry, () => {
      assert.deepEqual(JSON.parse(execFileSync(process.execPath, args, asWorker)), first);
    });
  }
  withAcl(root, "everyone allow add_subdirectory,delete_child", refusesQueueOpen);
  withAcl(workerDirectory, "everyone allow list,search,file_inherit,directory_inherit", refusesQueueOpen);
  withAcl(database, "everyone allow read", refusesQueueOpen);

  const crash = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE; UPDATE submissions SET receipt = 'not-committed';");
    process.kill(process.pid, "SIGKILL");
  `, database], asWorker);
  assert.equal(crash.signal, "SIGKILL");
  const journal = database + "-journal";
  assert.equal(lstatSync(journal).uid, workerUid);
  assert.equal(lstatSync(journal).mode & 0o777, 0o600);
  withAcl(journal, "everyone allow read", refusesQueueOpen);
  for (const path of [database, journal]) {
    assert.equal(spawnSync("/bin/cat", [path], asDesktop).status, 1);
    const overwrite = spawnSync("/bin/sh", ["-c", 'printf changed > "$1"', "probe", path], asDesktop);
    assert.notEqual(overwrite.status, 0);
    assert.match(overwrite.stderr, /Permission denied/);
  }
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, args, asWorker)), first);
  console.log("Separate macOS identities, ACL refusal, protected database and journal, and crash recovery passed.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
