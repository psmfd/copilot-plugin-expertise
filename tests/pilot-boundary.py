"""Exercise CLI pilot publication and search under separate macOS identities."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import pwd
import runpy
import subprocess
import sys
from unittest import TestCase
from unittest.mock import patch


PROJECT = Path(__file__).resolve().parents[1]
PUBLISHER = PROJECT / "scripts" / "publish-snapshot.py"
ATTRIBUTE = "com.psmfd.expertise-snapshot.sha256"
FIRST = {
    "id": "cli-pilot-backup",
    "title": "CLI pilot database backup",
    "body": "Use SQLite's online backup API to copy an open database.",
    "source": "Synthetic approved CLI pilot note A",
    "status": "approved",
}
SECOND = {
    "id": "cli-pilot-refresh",
    "title": "Quartzharbor lifecycle",
    "body": "The refreshed operator publication contains this record.",
    "source": "Synthetic approved CLI pilot note B",
    "status": "approved",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--reader", required=True)
    parser.add_argument("--node", type=Path, required=True)
    args = parser.parse_args()
    reader = pwd.getpwnam(args.reader)
    if sys.platform != "darwin" or os.geteuid() != 0 or reader.pw_uid == 0:
        parser.error("Use a disposable macOS installation and an unprivileged reader.")
    os.umask(0o077)
    root = args.root
    publisher = [sys.executable, "-I", PUBLISHER, "--root", root]
    subprocess.run([*publisher, "init-pilot", "--reader-gid", str(reader.pw_gid)], check=True)
    private = root / "private"
    export = private / "qualified-export.json"
    published = root / "published"
    current = published / "current.sqlite3"
    module = root / "plugin" / "extensions" / "expertise" / "snapshot-reader.mjs"

    def as_reader(*argv, check=True):
        return subprocess.run(argv, user=reader.pw_uid, group=reader.pw_gid, extra_groups=[],
                              cwd=published, env={"LANG": "C.UTF-8", "HOME": reader.pw_dir},
                              capture_output=True, text=True, check=check)

    def query(words):
        code = """
            const { searchSnapshot } = await import(process.argv[1]);
            console.log(JSON.stringify(await searchSnapshot({query: process.argv[2]})));
        """
        return json.loads(as_reader(args.node, "--input-type=module", "-e", code, module.as_uri(), words).stdout)

    def draft(records):
        export.write_text(json.dumps({"version": 1, "entries": records}))

    def run(*argv, check=True):
        return subprocess.run([*publisher, *argv], capture_output=True, text=True, check=check)

    def rejected():
        assert run("publish-pilot", export, check=False).returncode != 0
        assert hashlib.sha256(current.read_bytes()).hexdigest() == initial
        assert list(published.iterdir()) == [current]

    draft([FIRST])
    initial = run("publish-pilot", export).stdout.strip()
    assert "cli-pilot-backup" in query("database backup")
    assert FIRST["source"] in query("database backup")
    assert query("Quartzharbor") == "No approved expertise entries matched."
    distinct = " ".join(chr(0x4e00 + index) for index in range(996))
    for words in ("zzzz " * 32 + "SQLite", "z " * 996 + "SQLite", distinct + " SQLite"):
        assert "cli-pilot-backup" in query(words)
    assert query("zzzz " * 32 + "Quartzharbor") == "No approved expertise entries matched."

    draft([FIRST, dict(SECOND, status="pending")])
    rejected()
    draft([FIRST, FIRST])
    rejected()
    export.write_text('{"version":1,"version":1,"entries":' + json.dumps([FIRST]) + "}")
    rejected()
    draft([FIRST])
    export.chmod(0o644)
    rejected()
    export.chmod(0o600)

    draft([SECOND])
    implementation = runpy.run_path(str(PUBLISHER))
    pilot_publish = implementation["pilot_publish"]
    function_globals = pilot_publish.__globals__
    history = private / "history"
    flush_directory = function_globals["flush_directory"]
    assertions = TestCase()

    def fail_history_sync(path):
        if path == history:
            raise OSError("synthetic history sync failure")
        flush_directory(path)

    # The first try adds the archive. The second finds it already present.
    with patch.dict(function_globals, {"flush_directory": fail_history_sync}):
        for _ in range(2):
            with assertions.assertRaisesRegex(OSError, "synthetic history sync failure"):
                pilot_publish(root, entries=export)
            assert len(list(history.glob("*.sqlite3"))) == 2
            assert hashlib.sha256(current.read_bytes()).hexdigest() == initial
            assert list(published.iterdir()) == [current]

    replace = os.replace

    def fail_activation(source, target):
        if Path(target) == current:
            raise OSError("synthetic pre-activation failure")
        return replace(source, target)

    with patch.object(os, "replace", fail_activation):
        try:
            pilot_publish(root, entries=export)
        except OSError as error:
            assert str(error) == "synthetic pre-activation failure"
        else:
            raise AssertionError("Expected a synthetic interruption.")
    assert hashlib.sha256(current.read_bytes()).hexdigest() == initial
    assert list(published.iterdir()) == [current]

    refreshed = run("publish-pilot", export).stdout.strip()
    assert refreshed != initial and "cli-pilot-refresh" in query("Quartzharbor")
    assert query("database backup") == "No approved expertise entries matched."
    assert list(published.iterdir()) == [current]
    assert as_reader("/bin/cat", private / "history" / f"{initial}.sqlite3", check=False).returncode
    assert as_reader("/bin/sh", "-c", 'printf changed > "$1"', "sh", current, check=False).returncode
    assert as_reader("/bin/cat", export, check=False).returncode

    subprocess.run(["/usr/bin/xattr", "-w", ATTRIBUTE, "0" * 64, current], check=True)
    assert query("Quartzharbor")["resultType"] == "failure"
    run("rollback-pilot", initial)
    assert "cli-pilot-backup" in query("database backup")
    assert query("Quartzharbor") == "No approved expertise entries matched."
    assert hashlib.sha256(current.read_bytes()).hexdigest() == initial
    assert list(published.iterdir()) == [current]
    print("Pilot approval, provenance, OS separation, interruption, integrity, refresh, and rollback passed.")


if __name__ == "__main__":
    main()
