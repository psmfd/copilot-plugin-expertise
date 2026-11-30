"""Qualify the operator review command with real sudo policy and terminal input."""

import argparse
from contextlib import closing
import errno
import json
import os
from pathlib import Path
import pty
import pwd
import re
import select
import shutil
import signal
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time


SOURCE = Path(__file__).resolve().parents[1]
SUDO = "/usr/bin/sudo"
PYTHON = "/usr/bin/python3"
BASE_ENV = {"LANG": "C.UTF-8", "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"}


def identity(account):
    return {"user": account.pw_uid, "group": account.pw_gid, "extra_groups": []}


def terminal_session(argv, account, receipt=None, action="approve"):
    pid, fd = pty.fork()
    if pid == 0:
        try:
            os.setgroups([])
            os.setgid(account.pw_gid)
            os.setuid(account.pw_uid)
            os.execve(argv[0], [str(arg) for arg in argv], BASE_ENV)
        finally:
            os._exit(126)

    body = bytearray()
    remaining = b""
    prompts = (
        rb"Enter one receipt to review, or press Enter to cancel: ",
        rb"Enter next to continue, or press Enter to cancel: ",
        rb"Enter approve ([a-f0-9]{8}) or reject [a-f0-9]{8}\. Press Enter to cancel: ",
    )
    matcher = re.compile(b"|".join(prompts))
    deadline = time.monotonic() + 20
    try:
        while True:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([fd], [], [], left)[0]:
                raise TimeoutError(body.decode("utf8", "replace"))
            try:
                data = os.read(fd, 8192)
            except OSError as error:
                if error.errno == errno.EIO:
                    break
                raise
            if not data:
                break
            body.extend(data)
            remaining += data
            while match := matcher.search(remaining):
                if receipt is None:
                    raise AssertionError("Unauthorized call presented a review prompt.")
                text = match.group()
                if text.startswith(b"Enter one receipt"):
                    reply = receipt
                elif text.startswith(b"Enter next"):
                    reply = "next"
                else:
                    reply = f"{action} {match.group(1).decode()}"
                os.write(fd, (reply + "\n").encode())
                remaining = remaining[match.end():]
            remaining = remaining[-1024:]
        _, status = os.waitpid(pid, 0)
        pid = 0
        return os.waitstatus_to_exitcode(status), body.decode("utf8", "replace")
    finally:
        os.close(fd)
        if pid:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)


def check_unsafe_installation(command, reviewer, node, install, database, worker_uid):
    original = database.read_bytes()
    real_node = node.with_name("original-node")
    node.rename(real_node)
    node.write_text("#!/bin/sh\nprintf 'Node started before verification.\\n'\nexit 37\n")
    node.chmod(0o755)

    def refuses():
        status, display = terminal_session(command, reviewer)
        assert status == 2 and "Operator review is unavailable or unauthorized." in display, display
        assert database.read_bytes() == original
        assert not database.with_name("pending.sqlite3-journal").exists()

    module = install / "scripts/operator-review-terminal.mjs"
    helper = install / "extensions/expertise/pending-store-macos-acl.py"
    ancestor = helper.parent
    saved = helper.with_name("saved-acl-helper")
    try:
        # Prove the tripwire itself executes for an otherwise trusted tree.
        status, display = terminal_session(command, reviewer)
        assert status == 37 and "Node started before verification." in display, display

        node.chmod(0o775)
        refuses()
        node.chmod(0o755)
        os.chown(module, worker_uid, 0)
        refuses()
        os.chown(module, 0, 0)
        ancestor.chmod(0o775)
        refuses()
        ancestor.chmod(0o755)

        for path, acl in [(helper, "everyone allow write"), (ancestor, "everyone allow delete_child")]:
            mode = path.stat().st_mode
            subprocess.run(["/bin/chmod", "+a", acl, path], check=True)
            try:
                assert path.stat().st_mode == mode
                refuses()
            finally:
                subprocess.run(["/bin/chmod", "-N", path], check=True)

        helper.rename(saved)
        refuses()
        helper.symlink_to(saved)
        refuses()
        helper.unlink()
        os.link(saved, helper)
        refuses()
        helper.unlink()
        saved.rename(helper)
    finally:
        node.unlink()
        real_node.rename(node)


def qualify(install, runtime):
    reviewer = pwd.getpwnam("daemon")
    submitter = pwd.getpwnam("_www")
    worker_uid = worker_gid = 12000
    assert subprocess.run(["/usr/bin/id", "-un", str(worker_uid)], capture_output=True).returncode == 1

    install.chmod(0o755)
    node = install / "node"
    shutil.copyfile(runtime, node)
    node.chmod(0o755)
    for relative in (
        "extensions/expertise/candidate-contract.mjs",
        "extensions/expertise/pending-store.mjs",
        "extensions/expertise/pending-database.mjs",
        "extensions/expertise/pending-store-macos-acl.py",
        "extensions/expertise/operator-review.mjs",
        "scripts/operator-review-terminal.mjs",
        "scripts/review-pending.mjs",
        "scripts/verify-review-launch.py",
    ):
        target = install / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SOURCE / relative, target)
        target.chmod(0o644)

    # The queue is outside the version-specific code tree.
    private = install.parent / (install.name + "-queue")
    private.mkdir(mode=0o700)
    os.chown(private, worker_uid, worker_gid)
    database = private / "pending.sqlite3"
    config = install / "review-config"
    config.mkdir(mode=0o700)
    policy = config / "review-policy.json"
    policy.touch(mode=0o600)
    policy.write_text(json.dumps({
        "queueDirectory": str(private), "workerUid": worker_uid, "workerGid": worker_gid,
        "reviewerUids": [reviewer.pw_uid],
    }))
    cli = install / "scripts/review-pending.mjs"
    verifier = install / "scripts/verify-review-launch.py"

    fixture = {
        "domain": "SQLite", "title": "Validate fixture recovery", "body": "Synthetic exact body.\r\nLeave pending on denial.",
        "entryType": "Pattern", "severity": "Warning", "proposedBy": "untrusted-claim",
        "dedupeQuery": "fixture recovery", "canonical_blob_sha": "a" * 40,
    }
    seed = f"""
      import {{ openPendingStore }} from {json.dumps((install / 'extensions/expertise/pending-store.mjs').as_uri())};
      const store = openPendingStore(process.argv[1]);
      const candidate = JSON.parse(process.argv[2]);
      const origin = {{sessionId:"session", invocationId:"child", agentId:"shell-expert"}};
      const receipts = [Number(process.argv[3]), Number(process.argv[4]), Number(process.argv[3])].map((uid, index) =>
        store.submit(Buffer.from(JSON.stringify({{
          idempotencyKey:"00000000-0000-4000-8000-00000000000" + (index + 1), candidate
        }})), {{...origin, uid}}).receipt
      );
      store.close();
      console.log(JSON.stringify(receipts));
    """
    approve_receipt, self_receipt, reject_receipt = json.loads(subprocess.check_output(
        [node, "--input-type=module", "-e", seed, private, json.dumps(fixture),
         str(submitter.pw_uid), str(reviewer.pw_uid)],
        user=worker_uid, group=worker_gid, extra_groups=[], env=BASE_ENV, cwd=install,
    ))

    command = [SUDO, "-n", PYTHON, "-I", "-B", verifier]
    rule_dir = Path("/private/etc/sudoers.d")
    assert rule_dir.is_dir(), "The disposable guest must include sudoers.d."
    rule = rule_dir / ("expertise_c6_test_" + install.parent.name.rsplit(".", 1)[-1])
    created = False
    try:
        with rule.open("x") as stream:
            created = True
            os.fchmod(stream.fileno(), 0o440)
            stream.write(
                f"Cmnd_Alias EXPERTISE_C6_TEST = {PYTHON} -I -B {verifier}\n"
                "Defaults!EXPERTISE_C6_TEST env_reset, !use_pty\n"
                f"{reviewer.pw_name} ALL = (root) NOPASSWD: NOSETENV: EXPERTISE_C6_TEST\n"
            )
        subprocess.run(["/usr/sbin/visudo", "-c", "-f", rule], check=True, stdout=subprocess.DEVNULL)
        os.chdir(install)

        denied = subprocess.run(command, **identity(reviewer), env=BASE_ENV, input=b"", capture_output=True)
        assert denied.returncode == 2 and b"unauthorized" in denied.stderr, denied
        denied = subprocess.run(["/bin/cat", database], **identity(submitter), capture_output=True)
        assert denied.returncode != 0 and not denied.stdout
        assert terminal_session(command, submitter)[0] != 0
        assert terminal_session([node, cli], submitter)[0] == 2
        assert terminal_session([SUDO, "-n", node, cli], reviewer)[0] != 0
        assert terminal_session([*command, "--yes"], reviewer)[0] != 0
        check_unsafe_installation(command, reviewer, node, install, database, worker_uid)

        status, display = terminal_session(command, reviewer, self_receipt)
        assert status == 1 and "Start a fresh review" in display and "Synthetic exact body" not in display, display
        status, display = terminal_session(command, reviewer, approve_receipt)
        assert status == 0 and "Approved. The decision is recorded." in display, display
        assert "Synthetic exact body." in display and "untrusted-claim" in display
        status, display = terminal_session(command, reviewer, reject_receipt, "reject")
        assert status == 0 and "Rejected. The decision is recorded." in display, display

        with closing(sqlite3.connect(database)) as db:
            decisions = db.execute(
                "SELECT receipt, action, reviewer, mechanism FROM review_decisions ORDER BY action"
            ).fetchall()
        assert decisions == [
            (approve_receipt, "approved", f"uid:{reviewer.pw_uid}", "operator-tty-v1"),
            (reject_receipt, "rejected", f"uid:{reviewer.pw_uid}", "operator-tty-v1"),
        ]
        assert database.stat().st_uid == worker_uid and stat.S_IMODE(database.stat().st_mode) == 0o600
    finally:
        if created:
            rule.unlink()
        os.chdir("/private/tmp")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--disposable-guest", action="store_true", required=True)
    parser.add_argument("--node", type=Path, required=True)
    config = parser.parse_args()
    if sys.platform != "darwin" or os.geteuid() != 0:
        parser.error("Run as root in a disposable macOS guest.")
    vm = subprocess.run(["/usr/sbin/sysctl", "-n", "kern.hv_vmm_present"], capture_output=True)
    if vm.returncode or vm.stdout.strip() != b"1":
        parser.error("The sudo test requires a macOS virtual machine.")
    os.umask(0o022)
    with tempfile.TemporaryDirectory(prefix="expertise-c6-install-", dir="/private/var/db") as directory:
        root = Path(directory)
        root.chmod(0o755)
        installation = root / "release"
        installation.mkdir()
        qualify(installation, config.node.resolve(strict=True))
    print("C6 macOS boundary passed: pre-Node refusal, scoped sudo, separate identities, real terminal decisions.")


if __name__ == "__main__":
    main()
