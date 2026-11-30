"""Qualify the editor reader against a disposable macOS pilot installation."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import pwd
import select
import sqlite3
import subprocess
import sys


PROJECT = Path(__file__).resolve().parents[1]
ATTRIBUTE = "com.psmfd.expertise-snapshot.sha256"
APPROVED = [
    {"id": "editor-backup", "title": "SQLite online backup", "body": "Use the backup API.",
     "source": "Synthetic editor backup reference", "status": "approved"},
    {"id": "editor-restore", "title": "SQLite backup restoration", "body": "Verify a sample restore.",
     "source": "Synthetic editor restoration reference", "status": "approved"},
]


def rows(result):
    return [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{"id":')]


def verify_mid_query_replacement(policy, node, module, request, reader, root, replace):
    fixture = """
      import childProcess from "node:child_process";
      import { once } from "node:events";
      import { syncBuiltinESMExports } from "node:module";
      import { promisify } from "node:util";
      const original = childProcess.execFile;
      const execute = promisify(original);
      childProcess.execFile = Object.assign((...args) => original(...args), {
        [promisify.custom]: async (path, ...args) => {
          const output = await execute(path, ...args);
          if (path === "/usr/bin/sqlite3") {
            console.log("sqlite-finished");
            await once(process.stdin, "data");
          }
          return output;
        },
      });
      syncBuiltinESMExports();
      const { searchSnapshotForEditor } = await import(process.argv[1]);
      const result = await searchSnapshotForEditor(JSON.parse(process.argv[2]));
      console.log(JSON.stringify(result));
    """
    with subprocess.Popen(
        [*policy, node, "--input-type=module", "-e", fixture, module.as_uri(), json.dumps(request)],
        user=reader.pw_uid, group=reader.pw_gid, extra_groups=[], cwd=root,
        env={"LANG": "C.UTF-8"}, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True,
    ) as process:
        try:
            assert select.select([process.stdout], [], [], 15)[0], "SQLite rendezvous timed out."
            assert process.stdout.readline().strip() == "sqlite-finished"
            replace()
            stdout, stderr = process.communicate("resume\n", timeout=15)
            result = json.loads(stdout)
            assert process.returncode == 0 and isinstance(result, dict) and result.get("resultType") == "failure", (
                stdout, stderr,
            )
        finally:
            if process.poll() is None:
                process.kill()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--reader", required=True)
    parser.add_argument("--node", required=True, type=Path)
    parser.add_argument("--node-sha256", required=True)
    args = parser.parse_args()
    reader = pwd.getpwnam(args.reader)
    if sys.platform != "darwin" or os.geteuid() != 0 or reader.pw_uid == 0:
        parser.error("Use macOS, a disposable install root, and separate reader and operator identities.")
    os.umask(0o077)
    root = args.root
    publish = [sys.executable, "-I", PROJECT / "scripts/publish-snapshot.py", "--root", root]
    subprocess.run([*publish, "init-pilot", "--reader-gid", str(reader.pw_gid)], check=True)
    private = root / "private"
    draft = private / "approved-export.json"
    draft.write_text(json.dumps({"version": 1, "entries": APPROVED}))
    (private / "pending.txt").write_text("Synthetic pending-only marker quartzharbor.\n")
    subprocess.run([*publish, "publish-pilot", draft], check=True, stdout=subprocess.DEVNULL)
    cli_module = root / "plugin" / "extensions" / "expertise" / "snapshot-reader.mjs"
    current = root / "published" / "current.sqlite3"
    initial = hashlib.sha256(current.read_bytes()).hexdigest()
    cli_reader = hashlib.sha256(cli_module.read_bytes()).hexdigest()
    subprocess.run([*publish, "install-editor-search-command", args.node, args.node_sha256], check=True)
    release = root / "vscode-reader" / "v1"
    inactive = private / "editor-reader-v1"
    assert inactive.is_dir() and not release.exists()
    subprocess.run([*publish, "activate-editor-search-command"], check=True)
    command = release / "bin" / "expertise-search-editor"
    canary = release / "bin" / "sandbox-probe" / "deny-read"
    module = release / "plugin" / "extensions" / "expertise" / "snapshot-reader.mjs"
    node = release / "bin" / "node"
    policy = [
        "/usr/bin/sandbox-exec", "-D", f"CANARY={canary}", "-p",
        '(version 1)(allow default)(deny file-read-data (literal (param "CANARY")))',
    ]

    def run(argv, request=None):
        return subprocess.run(argv, user=reader.pw_uid, group=reader.pw_gid, extra_groups=[],
                              cwd=root, env={"LANG": "C.UTF-8"}, input=request, capture_output=True,
                              text=True, timeout=15, check=False)

    def query(value, *, confined=True):
        return run([*(policy if confined else []), command], json.dumps(value))

    def refused(result, reason=None):
        assert result.returncode != 0 and not result.stdout and result.stderr, result
        if reason:
            assert result.stderr.strip() == f"The required editor sandbox restriction could not be verified ({reason}).", result

    assert run(["/bin/cat", canary]).returncode == 0
    assert run([*policy, "/bin/cat", canary]).returncode != 0
    assert run([*policy, "/bin/cat", private / "pending.txt"]).returncode != 0
    request = {"query": "sqlite backup", "limit": 2}
    refused(query(request, confined=False), "canary denial missing")
    marker = module.with_name("pilot-version")
    refused(run([
        "/usr/bin/sandbox-exec", "-D", f"CANARY={canary}", "-D", f"MARKER={marker}", "-p",
        '(version 1)(allow default)(deny file-read-data (literal (param "CANARY")) (literal (param "MARKER")))',
        command,
    ], json.dumps(request)), "reader marker access")
    baseline = query(request)
    assert baseline.returncode == 0 and len(rows(baseline)) == 2, baseline
    assert len(rows(query(dict(request, limit=1)))) == 1
    standalone_args = [node, "--input-type=module", "-e", """
      const { searchSnapshot } = await import(process.argv[1]);
      const result = await searchSnapshot(JSON.parse(process.argv[2]));
      if (typeof result !== "string") process.exit(1);
      console.log(result);
    """, cli_module.as_uri(), json.dumps(request)]
    standalone = run(standalone_args)
    assert standalone.returncode == 0 and rows(standalone) == rows(baseline), standalone
    assert query({"query": "quartzharbor"}).stdout.strip() == "No approved expertise entries matched."
    for invalid in (dict(request, path=str(private)), dict(request, limit=11), {"query": "bad\ntext"}):
        refused(query(invalid))
    refused(run([*policy, command], '{"query":'))

    renamed = canary.with_name("renamed")
    canary.rename(renamed)
    refused(query(request), "canary directory contents")
    renamed.rename(canary)
    generation = hashlib.sha256(current.read_bytes()).hexdigest()
    subprocess.run(["/usr/bin/xattr", "-w", ATTRIBUTE, "0" * 64, current], check=True)
    refused(query(request))
    subprocess.run([*publish, "rollback-pilot", generation], check=True, stdout=subprocess.DEVNULL)
    sidecar = current.with_suffix(".sqlite3-wal")
    sidecar.touch()
    refused(query(request))
    sidecar.unlink()
    original = current.with_name("saved.sqlite3")
    current.rename(original)
    refused(query(request))
    current.symlink_to(original)
    refused(query(request))
    current.unlink()
    original.rename(current)
    current.chmod(0o444)
    refused(query(request))
    current.chmod(0o600)
    with sqlite3.connect(current) as database:
        database.execute("PRAGMA user_version = 7")
    current.chmod(0o440)
    subprocess.run(["/usr/bin/xattr", "-w", ATTRIBUTE, hashlib.sha256(current.read_bytes()).hexdigest(), current],
                   check=True)
    refused(query(request))
    subprocess.run([*publish, "rollback-pilot", generation], check=True, stdout=subprocess.DEVNULL)
    assert rows(query(request)) == rows(baseline)
    verify_mid_query_replacement(
        policy, node, module, request, reader, root,
        lambda: subprocess.run([*publish, "rollback-pilot", generation], check=True, stdout=subprocess.DEVNULL),
    )
    subprocess.run([*publish, "deactivate-editor-search-command"], check=True)
    assert inactive.is_dir() and not release.exists()
    assert hashlib.sha256(current.read_bytes()).hexdigest() == initial
    assert hashlib.sha256(cli_module.read_bytes()).hexdigest() == cli_reader
    standalone_args[0] = args.node
    assert rows(run(standalone_args)) == rows(baseline)
    subprocess.run([*publish, "activate-editor-search-command"], check=True)
    assert rows(query(request)) == rows(baseline)
    print("Editor activation and rollback, read-only sandbox, CLI parity, and snapshot rejection checks passed.")


if __name__ == "__main__":
    main()
