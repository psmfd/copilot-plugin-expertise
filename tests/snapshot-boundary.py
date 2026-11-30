"""Exercise the synthetic snapshot with two real OS identities."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import pwd
import runpy
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch


PROJECT = Path(__file__).resolve().parents[1]
PUBLISHER = PROJECT / "scripts" / "publish-snapshot.py"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reader", default="nobody")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error("Run as the operator in a disposable OS environment.")
    reader = pwd.getpwnam(args.reader)
    if reader.pw_uid == 0:
        parser.error("The reader must be unprivileged.")
    node = shutil.which("node")
    if not node:
        parser.error("Node must be installed in the test OS.")
    os.umask(0o077)
    run_as_reader = (["/usr/sbin/runuser", "-u", args.reader, "--"]
                     if sys.platform.startswith("linux") else ["/usr/bin/sudo", "-n", "-u", args.reader, "--"])

    with tempfile.TemporaryDirectory(prefix="expertise-snapshot-", dir=Path("/tmp").resolve()) as scratch:
        parent = Path(scratch)
        parent.chmod(0o755)
        root = parent / "operator-install"
        workspace = parent / "reader-workspace"
        workspace.mkdir()
        os.chown(workspace, reader.pw_uid, reader.pw_gid)
        publisher = [sys.executable, "-I", PUBLISHER, "--root", root]
        subprocess.run([*publisher, "init", "--reader-gid", str(reader.pw_gid)], check=True)

        def operator(*argv):
            return subprocess.check_output([*publisher, *argv], text=True).strip()

        def read(*argv, check=True):
            return subprocess.run([*run_as_reader, *argv], cwd=workspace, check=check,
                                  capture_output=True, text=True)

        module = root / "plugin/extensions/expertise/snapshot-reader.mjs"
        published = root / "published"
        selector = published / "active.json"

        def query(text):
            js = """
                const { searchSnapshot } = await import(process.argv[1]);
                const result = await searchSnapshot({query: process.argv[2]});
                console.log(JSON.stringify(result));
            """
            return json.loads(read(node, "--input-type=module", "-e", js, module.as_uri(), text).stdout)

        initial = operator("publish", "initial")
        assert "sqlite-online-backup" in query("SQLite backup")
        assert query("fjordwhistle").startswith("No approved")
        assert query("publication canary").startswith("No approved")
        initial_path = published / f"{initial}.sqlite3"
        assert b"fjordwhistle" not in initial_path.read_bytes()
        assert read("/usr/bin/sqlite3", "-readonly", initial_path, "SELECT count(*) FROM entries;").stdout.strip() == "2"

        def interrupted_activation(source, destination):
            if Path(destination) == selector:
                raise OSError("synthetic failure before activation")
            return replace(source, destination)

        replace = os.replace
        snapshot = runpy.run_path(str(PUBLISHER))
        with patch.object(os, "replace", interrupted_activation):
            try:
                snapshot["publish"](root, revision=2)
            except OSError as error:
                assert str(error) == "synthetic failure before activation"
            else:
                raise AssertionError("Activation unexpectedly succeeded.")
        assert json.loads(selector.read_text())["generation"] == initial
        assert query("publication canary").startswith("No approved")

        def fail_directory_sync(_):
            raise OSError("synthetic directory sync failure")

        with patch.dict(snapshot["activate"].__globals__, {"flush_directory": fail_directory_sync}):
            try:
                snapshot["publish"](root, revision=2)
            except RuntimeError as error:
                assert "Activation switched" in str(error)
            else:
                raise AssertionError("A committed but unsynced activation went unreported.")
        assert "publication-canary" in query("publication canary")

        refreshed = operator("publish", "refreshed")
        assert refreshed != initial
        assert "publication-canary" in query("publication canary")
        refreshed_path = published / f"{refreshed}.sqlite3"
        (workspace / "alias").symlink_to(published, target_is_directory=True)
        os.lchown(workspace / "alias", reader.pw_uid, reader.pw_gid)
        replacement = workspace / "replacement.txt"
        read("/bin/sh", "-c", 'printf workspace-control > "$1"', "sh", replacement)

        attempts = (
            ("private corpus read", "/bin/cat", root / "private/canonical.sqlite3"),
            ("snapshot write", "/bin/sh", "-c", 'printf modified > "$1"', "sh", refreshed_path),
            ("selector write", "/bin/sh", "-c", 'printf modified > "$1"', "sh", selector),
            ("runtime write", "/bin/sh", "-c", 'printf modified > "$1"', "sh", module),
            ("file replacement", "/bin/mv", "-f", replacement, refreshed_path),
            ("unlink", "/bin/rm", refreshed_path),
            ("parent rename", "/bin/mv", published, root / "substituted"),
            ("ancestor rename", "/bin/mv", root, parent / "substituted"),
            ("chmod", "/bin/chmod", "660", refreshed_path),
            ("symlink write", "/bin/sh", "-c", 'printf modified > "$1"', "sh", workspace / "alias" / refreshed_path.name),
        )
        for label, *command in attempts:
            assert read(*command, check=False).returncode != 0, label
            print(f"Denied {label}")
        assert hashlib.sha256(refreshed_path.read_bytes()).hexdigest() == refreshed
        assert "publication-canary" in query("publication canary")

        prior = initial_path.stat()
        initial_path.chmod(0o640)
        try:
            failure = subprocess.run([*publisher, "rollback", initial], capture_output=True)
            assert failure.returncode != 0
            assert json.loads(selector.read_text())["generation"] == refreshed
        finally:
            initial_path.chmod(prior.st_mode & 0o777)
        operator("rollback", initial)
        assert query("publication canary").startswith("No approved")
        assert "sqlite-online-backup" in query("SQLite backup")
        initial_path.chmod(0o640)
        try:
            assert query("SQLite backup")["resultType"] == "failure"
        finally:
            initial_path.chmod(prior.st_mode & 0o777)
        original = initial_path.read_bytes()
        try:
            initial_path.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
            assert query("SQLite backup")["resultType"] == "failure"
        finally:
            initial_path.write_bytes(original)
        assert not any(path.name.endswith(("-wal", "-shm", "-journal")) for path in published.iterdir())
        print("Approved-only search, independent identities, interruption, rollback, and fail-closed checks passed.")


if __name__ == "__main__":
    main()
