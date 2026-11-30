"""Publish operator-owned expertise snapshots."""

import argparse
from contextlib import closing, contextmanager
import ctypes
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unicodedata


SOURCE = Path(__file__).resolve().parents[1]
APP_ID = 1163415635
PILOT_APP_ID = 1163415636
VERSION = 1
PILOT_DIGEST = "com.psmfd.expertise-snapshot.sha256"
PILOT_MARKER = "pilot-version"
EDITOR_VERSION = "v1"
MAX_PILOT_INPUT = 65_536
MAX_PILOT_ARTIFACT = 1_048_576
GENERATION = re.compile(r"[a-f0-9]{64}")
RECORDS = (
    ("sqlite-online-backup", "SQLite online backup",
     "Use SQLite's online backup API to copy an open database.", "approved", 1),
    ("postgres-recovery", "Test a database restore",
     "Restore a backup to a scratch database and verify representative records.", "approved", 1),
    ("pending-entry", "Pending fjordwhistle proposal",
     "The fjordwhistle content is private pending review.", "pending", 1),
    ("publication-canary", "Snapshot refresh canary",
     "This approved entry appears in the refreshed snapshot.", "approved", 2),
)


def check_directory(path, owner):
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("Use an absolute canonical installation path.")
    for current in (path, *path.parents):
        info = current.lstat()
        sticky = current != path and info.st_uid == 0 and info.st_mode & stat.S_ISVTX
        if (not stat.S_ISDIR(info.st_mode) or info.st_uid not in (owner, 0)
                or (info.st_mode & 0o022 and not sticky)):
            raise ValueError(f"Unsafe installation directory: {current}")
    if path.lstat().st_uid != owner:
        raise ValueError("Installation owner does not match the publisher.")


def open_readonly(path):
    return sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)


def digest(path):
    checksum = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(65_536), b""):
            checksum.update(block)
    return checksum.hexdigest()


def flush(path):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        os.fsync(stream.fileno())


def flush_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def reader_permissions(path, gid, *, directory=False):
    os.chown(path, -1, gid)
    path.chmod(0o750 if directory else 0o440)


def install_without_replacing(source, destination):
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        rename = libc.renamex_np
        rename.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint)
        result = rename(os.fsencode(source), os.fsencode(destination), 0x00000004)  # RENAME_EXCL
    elif sys.platform == "linux" and hasattr(libc, "renameat2"):
        rename = libc.renameat2
        rename.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
        # AT_FDCWD and RENAME_NOREPLACE from Linux's userspace headers.
        result = rename(-100, os.fsencode(source), -100, os.fsencode(destination), 1)
    else:
        raise OSError(errno.ENOTSUP, "Atomic no-replace installation is unavailable.", destination)
    if result != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), destination)


def initialize(root, gid, *, pilot=False):
    check_directory(root.parent, 0)
    if os.path.lexists(root):
        raise FileExistsError(errno.EEXIST, "An installation path already exists.", root)
    with tempfile.TemporaryDirectory(prefix=".expertise-init-", dir=root.parent) as staging:
        installation = Path(staging) / "installation"
        build_installation(installation, gid, pilot=pilot)
        install_without_replacing(installation, root)
        try:
            flush_directory(root.parent)
        except OSError as error:
            raise RuntimeError(
                "Installation is visible, but its parent directory sync failed. Inspect it before retrying."
            ) from error


def build_installation(root, gid, *, pilot):
    root.mkdir(mode=0o700)
    for name in ("private", "published", "plugin"):
        (root / name).mkdir(mode=0o700)
    private = root / "private"
    if pilot:
        (private / "history").mkdir(mode=0o700)
        flush_directory(private / "history")
    else:
        canonical = private / "canonical.sqlite3"
        with closing(sqlite3.connect(canonical)) as db, db:
            db.execute("CREATE TABLE records (id TEXT PRIMARY KEY, title TEXT, body TEXT, status TEXT, introduced INTEGER)")
            db.executemany("INSERT INTO records VALUES (?, ?, ?, ?, ?)", RECORDS)
        flush(canonical)
    flush_directory(private)

    plugin = root / "plugin"
    extension = plugin / "extensions" / "expertise"
    extension.mkdir(parents=True, mode=0o700)
    (plugin / "plugin.json").write_text(json.dumps({
        "name": "copilot-expertise-snapshot", "version": "0.1.0",
        "description": "Search the operator-approved expertise snapshot", "extensions": "extensions",
    }) + "\n")
    for source, destination in (
        ("snapshot-extension.mjs", "extension.mjs"),
        ("snapshot-reader.mjs", "snapshot-reader.mjs"),
    ):
        (extension / destination).write_bytes((SOURCE / "extensions" / "expertise" / source).read_bytes())
    if pilot:
        (extension / PILOT_MARKER).write_text("1\n")
    for path in sorted(plugin.rglob("*"), reverse=True):
        reader_permissions(path, gid, directory=path.is_dir())
        (flush_directory if path.is_dir() else flush)(path)
    for path in (plugin, root / "published", root):
        reader_permissions(path, gid, directory=True)
        flush_directory(path)


def install_vscode(root):
    check_directory(root, 0)
    if os.path.lexists(root / "plugin" / "extensions" / "expertise" / PILOT_MARKER):
        raise ValueError("The approved-corpus pilot is limited to Copilot CLI.")
    private = root / "private"
    check_directory(private, 0)
    if stat.S_IMODE(private.stat().st_mode) != 0o700:
        raise ValueError("Unsafe private staging directory.")
    installed = root / "vscode-extensions"
    if os.path.lexists(installed):
        raise ValueError("An operator-owned VS Code extension directory already exists.")
    source = SOURCE / "integrations" / "vscode"
    group = root.stat().st_gid
    with tempfile.TemporaryDirectory(dir=private) as temporary:
        registry = Path(temporary) / "extensions"
        manifest = json.loads((source / "package.json").read_text())
        extension_id = f"{manifest['publisher']}.{manifest['name']}"
        version = manifest["version"]
        directory_name = f"{extension_id}-{version}"
        extension = registry / directory_name
        extension.mkdir(parents=True, mode=0o700)
        for name in ("package.json", "extension.cjs"):
            target = extension / name
            target.write_bytes((source / name).read_bytes())
            reader_permissions(target, group)
            flush(target)
        index = registry / "extensions.json"
        index.write_text(json.dumps([{
            "identifier": {"id": extension_id},
            "version": version,
            "location": {"$mid": 1, "path": str(installed / directory_name), "scheme": "file"},
            "relativeLocation": directory_name,
            "metadata": {"source": "vsix"},
        }]) + "\n")
        reader_permissions(index, group)
        flush(index)
        for directory in (extension, registry):
            reader_permissions(directory, group, directory=True)
            flush_directory(directory)
        os.rename(registry, installed)
        flush_directory(root)


def build_snapshot(canonical, target, revision):
    with closing(open_readonly(canonical)) as source:
        if source.execute("SELECT * FROM records ORDER BY id").fetchall() != sorted(RECORDS):
            raise ValueError("The private database differs from the synthetic fixture.")
        approved = source.execute(
            "SELECT id, title, body FROM records WHERE status = 'approved' AND introduced <= ? ORDER BY id",
            (revision,),
        ).fetchall()
    write_snapshot(target, approved)


def install_search_command(root, node, expected_hash, *, editor=False):
    if sys.platform != "darwin" or not node.is_absolute() or not GENERATION.fullmatch(expected_hash):
        raise ValueError("Use an absolute macOS runtime path and its verified SHA-256.")
    active = root / "vscode-reader" / EDITOR_VERSION
    inactive = root / "private" / f"editor-reader-{EDITOR_VERSION}"
    installed = active / "bin" if editor else root / "bin"
    destination = inactive if editor else installed
    with publication_stage(root) as staging:
        if os.path.lexists(destination) or (editor and os.path.lexists(active)):
            raise ValueError("An operator-owned search command already exists.")
        if editor:
            marker = root / "plugin" / "extensions" / "expertise" / PILOT_MARKER
            if marker.read_bytes() != b"1\n":
                raise ValueError("The editor search command requires a pilot-format snapshot.")
        release = staging / "editor-release"
        directory = (release if editor else staging) / "bin"
        directory.mkdir(mode=0o700, parents=True)
        runtime = directory / "node"
        with os.fdopen(os.open(node, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as source:
            info = os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 150_000_000:
                raise ValueError("Unexpected search runtime file.")
            with runtime.open("xb") as target:
                remaining = info.st_size
                while remaining:
                    block = source.read(min(remaining, 1_048_576))
                    if not block:
                        raise ValueError("Search runtime changed while copying.")
                    target.write(block)
                    remaining -= len(block)
        if digest(runtime) != expected_hash:
            raise ValueError("Search runtime digest mismatch.")
        linkage = subprocess.check_output(
            ["/usr/bin/otool", "-L", runtime], env={"LANG": "C"}, text=True, timeout=10,
        )
        dependencies = [line.strip().split(" (", 1)[0] for line in linkage.splitlines()[1:]]
        if not dependencies or any(not path.startswith(("/System/Library/", "/usr/lib/")) for path in dependencies):
            raise ValueError("Use a search runtime that links only to macOS system libraries.")
        entrypoint = directory / "snapshot-command.mjs"
        shutil.copyfile(SOURCE / "extensions" / "expertise" / entrypoint.name, entrypoint)
        launcher = directory / ("expertise-search-editor" if editor else "expertise-search")
        mode = "editor" if editor else "standalone"
        launcher.write_text(
            "#!/bin/sh\nexec /usr/bin/env -i LANG=C.UTF-8 "
            f"{shlex.quote(str(installed / runtime.name))} "
            f'{shlex.quote(str(installed / entrypoint.name))} {mode} "$@"\n'
        )
        group = root.stat().st_gid
        if editor:
            extension = release / "plugin" / "extensions" / "expertise"
            extension.mkdir(mode=0o700, parents=True)
            reader = extension / "snapshot-reader.mjs"
            shutil.copyfile(SOURCE / "extensions" / "expertise" / reader.name, reader)
            (extension / PILOT_MARKER).write_bytes(b"1\n")
            for path in sorted((release / "plugin").rglob("*"), reverse=True):
                reader_permissions(path, group, directory=path.is_dir())
                (flush_directory if path.is_dir() else flush)(path)
            reader_permissions(release / "plugin", group, directory=True)
            flush_directory(release / "plugin")
            probe_directory = directory / "sandbox-probe"
            probe_directory.mkdir(mode=0o700)
            canary = probe_directory / "deny-read"
            canary.write_text("Expertise sandbox canary.\n")
            reader_permissions(canary, group)
            flush(canary)
            reader_permissions(probe_directory, group, directory=True)
            flush_directory(probe_directory)
        for path in (runtime, entrypoint, launcher):
            reader_permissions(path, group)
            if path != entrypoint:
                path.chmod(0o550)
            flush(path)
        reader_permissions(directory, group, directory=True)
        flush_directory(directory)
        if editor:
            reader_permissions(release, group, directory=True)
            flush_directory(release)
        os.rename(release if editor else directory, destination)
        flush_directory(destination.parent)


def set_editor_release_active(root, active):
    parent = root / "vscode-reader"
    installed = parent / EDITOR_VERSION
    inactive = root / "private" / f"editor-reader-{EDITOR_VERSION}"
    source, destination = (inactive, installed) if active else (installed, inactive)
    with publication_stage(root):
        check_directory(source, 0)
        group = root.stat().st_gid
        info = source.lstat()
        if info.st_gid != group or stat.S_IMODE(info.st_mode) != 0o750:
            raise ValueError("The editor release has unexpected permissions.")
        if active and not os.path.lexists(parent):
            parent.mkdir(mode=0o700)
            reader_permissions(parent, group, directory=True)
            flush_directory(root)
        check_directory(parent, 0)
        info = parent.lstat()
        if (info.st_gid != group or stat.S_IMODE(info.st_mode) != 0o750
                or os.path.lexists(destination)):
            raise ValueError("The editor release cannot be moved to its destination.")
        os.rename(source, destination)
        for path in (source.parent, destination.parent):
            flush_directory(path)


def write_snapshot(target, approved, *, pilot=False):
    columns = ", source TEXT NOT NULL" if pilot else ""
    placeholders = "?, ?, ?, ?" if pilot else "?, ?, ?"
    with closing(sqlite3.connect(target)) as db, db:
        db.executescript(f"""
            PRAGMA journal_mode = DELETE;
            PRAGMA application_id = {PILOT_APP_ID if pilot else APP_ID};
            PRAGMA user_version = {VERSION};
            CREATE TABLE entries (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL{columns});
            CREATE VIRTUAL TABLE entry_terms USING fts5(id UNINDEXED, title, body);
        """)
        db.executemany(f"INSERT INTO entries VALUES ({placeholders})", approved)
        db.executemany("INSERT INTO entry_terms VALUES (?, ?, ?)", (record[:3] for record in approved))
    with closing(open_readonly(target)) as db:
        if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise ValueError("Published SQLite consistency check failed.")
    flush(target)


def checked_generation(published, generation):
    if not GENERATION.fullmatch(generation):
        raise ValueError("Invalid snapshot generation.")
    path = published / f"{generation}.sqlite3"
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != published.stat().st_uid
            or info.st_gid != published.stat().st_gid or stat.S_IMODE(info.st_mode) != 0o440
            or info.st_nlink != 1 or digest(path) != generation):
        raise ValueError("Invalid snapshot artifact.")
    return path


def activate(root, stage, generation):
    published = root / "published"
    checked_generation(published, generation)
    pointer = stage / "active.json"
    pointer.write_text(json.dumps({"version": VERSION, "generation": generation}) + "\n")
    reader_permissions(pointer, published.stat().st_gid)
    flush(pointer)
    os.replace(pointer, published / "active.json")
    try:
        flush_directory(published)
    except OSError as error:
        raise RuntimeError(
            "Activation switched, but directory sync failed. Inspect active.json before retrying."
        ) from error


@contextmanager
def publication_stage(root):
    owner = root.lstat().st_uid
    for path in (root, root / "private", root / "published"):
        check_directory(path, owner)
    private = root / "private"
    if stat.S_IMODE(private.stat().st_mode) != 0o700:
        raise ValueError("Unsafe private staging directory.")
    lock_fd = os.open(private / "publish.lock", os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, "wb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(dir=private) as staging:
            yield Path(staging)


def publish(root, *, revision=None, generation=None):
    if (revision is None) == (generation is None):
        raise ValueError("Invalid publication arguments.")
    if os.path.lexists(root / "plugin" / "extensions" / "expertise" / PILOT_MARKER):
        raise ValueError("Use the pilot publication or rollback command for this installation.")
    with publication_stage(root) as stage:
        if revision is not None:
            artifact = stage / "snapshot.sqlite3"
            build_snapshot(root / "private" / "canonical.sqlite3", artifact, revision)
            generation = digest(artifact)
            published = root / "published"
            destination = published / f"{generation}.sqlite3"
            if not os.path.lexists(destination):
                reader_permissions(artifact, published.stat().st_gid)
                flush(artifact)
                os.replace(artifact, destination)
                flush_directory(published)
        activate(root, stage, generation)
    return generation


def unique_object(items):
    value = dict(items)
    if len(value) != len(items):
        raise ValueError("The pilot input contains a duplicate JSON field.")
    return value


def approved_records(path):
    check_directory(path.parent, 0)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        info = os.fstat(stream.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_nlink != 1
                or info.st_mode & 0o077 or info.st_size > MAX_PILOT_INPUT):
            raise ValueError("Use a private, operator-owned pilot export of at most 64 KiB.")
        raw = stream.read(MAX_PILOT_INPUT + 1)
    if len(raw) > MAX_PILOT_INPUT:
        raise ValueError("The pilot export exceeds 64 KiB.")
    document = json.loads(raw, object_pairs_hook=unique_object)
    if (not isinstance(document, dict) or set(document) != {"version", "entries"}
            or type(document["version"]) is not int or document["version"] != 1
            or not isinstance(document["entries"], list) or not 1 <= len(document["entries"]) <= 25):
        raise ValueError("Use a version 1 pilot export with one to 25 approved records.")
    rows = []
    ids = set()
    for number, entry in enumerate(document["entries"], 1):
        if (not isinstance(entry, dict) or set(entry) != {"id", "title", "body", "source", "status"}
                or entry["status"] != "approved"):
            raise ValueError(f"Pilot record {number} must have the supported fields and approved status.")
        identifier = entry["id"]
        if (not isinstance(identifier, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}", identifier)
                or identifier in ids):
            raise ValueError(f"Pilot record {number} has an invalid or duplicate ID.")
        for field, limit in (("title", 160), ("body", 4_096), ("source", 200)):
            value = entry[field]
            if (not isinstance(value, str) or not value.strip() or len(value) > limit
                    or any(unicodedata.category(char) in {"Cc", "Cs"} and
                           not (field == "body" and char in "\n\t") for char in value)):
                raise ValueError(f"Pilot record {number} has an invalid {field}.")
        ids.add(identifier)
        rows.append(tuple(entry[field] for field in ("id", "title", "body", "source")))
    return sorted(rows)


def activate_pilot(root, generation, artifact):
    published = root / "published"
    subprocess.run(["/usr/bin/xattr", "-w", PILOT_DIGEST, generation, artifact],
                   env={"LANG": "C"}, check=True)
    reader_permissions(artifact, published.stat().st_gid)
    flush(artifact)
    os.replace(artifact, published / "current.sqlite3")
    try:
        flush_directory(published)
    except OSError as error:
        raise RuntimeError(
            "Activation switched, but directory sync failed. Inspect the active snapshot before retrying."
        ) from error


def pilot_publish(root, *, entries=None, generation=None):
    if sys.platform != "darwin" or (entries is None) == (generation is None):
        raise ValueError("Use the macOS CLI pilot with exactly one publication source.")
    marker = root / "plugin" / "extensions" / "expertise" / PILOT_MARKER
    check_directory(marker.parent, 0)
    if marker.is_symlink() or not marker.is_file() or marker.read_bytes() != b"1\n":
        raise ValueError("Initialize a dedicated CLI pilot installation first.")
    history = root / "private" / "history"
    check_directory(history, 0)
    if stat.S_IMODE(history.stat().st_mode) != 0o700:
        raise ValueError("Unsafe private pilot history.")
    with publication_stage(root) as stage:
        if any(path.name != "current.sqlite3" for path in (root / "published").iterdir()):
            raise ValueError("The pilot publication directory contains an unexpected artifact.")
        artifact = stage / "snapshot.sqlite3"
        if entries is not None:
            write_snapshot(artifact, approved_records(entries), pilot=True)
            if artifact.stat().st_size > MAX_PILOT_ARTIFACT:
                raise ValueError("The pilot snapshot exceeds its size limit.")
            generation = digest(artifact)
            archive = history / f"{generation}.sqlite3"
            if not os.path.lexists(archive):
                private_copy = stage / "archive.sqlite3"
                shutil.copyfile(artifact, private_copy)
                flush(private_copy)
                os.rename(private_copy, archive)
        if not GENERATION.fullmatch(generation):
            raise ValueError("Invalid pilot generation.")
        archive = history / f"{generation}.sqlite3"
        info = archive.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_nlink != 1
                or stat.S_IMODE(info.st_mode) != 0o600 or info.st_size > MAX_PILOT_ARTIFACT
                or digest(archive) != generation):
            raise ValueError("The private pilot generation failed verification.")
        flush_directory(history)
        if entries is None:
            shutil.copyfile(archive, artifact)
        activate_pilot(root, generation, artifact)
    return generation


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    commands = parser.add_subparsers(dest="command", required=True)
    init = commands.add_parser("init")
    init.add_argument("--reader-gid", required=True, type=int)
    pilot_init = commands.add_parser("init-pilot")
    pilot_init.add_argument("--reader-gid", required=True, type=int)
    pilot_new = commands.add_parser("publish-pilot")
    pilot_new.add_argument("approved_export", type=Path)
    pilot_rollback = commands.add_parser("rollback-pilot")
    pilot_rollback.add_argument("still_approved_generation")
    commands.add_parser("install-vscode")
    search_command = commands.add_parser("install-search-command")
    search_command.add_argument("node", type=Path)
    search_command.add_argument("node_sha256")
    editor_search = commands.add_parser("install-editor-search-command")
    editor_search.add_argument("node", type=Path)
    editor_search.add_argument("node_sha256")
    commands.add_parser("activate-editor-search-command")
    commands.add_parser("deactivate-editor-search-command")
    new = commands.add_parser("publish")
    new.add_argument("revision", choices=("initial", "refreshed"))
    rollback = commands.add_parser("rollback")
    rollback.add_argument("generation")
    args = parser.parse_args()
    if sys.version_info < (3, 9):
        parser.error("Python 3.9 or later is required for the publisher.")
    if os.geteuid() != 0:
        parser.error("Run as the installation operator in the disposable administrator environment.")
    if not args.root.is_absolute() or ".." in args.root.parts:
        parser.error("Use an absolute canonical installation path.")
    os.umask(0o077)
    if args.command in ("init", "init-pilot"):
        pilot = args.command == "init-pilot"
        if pilot and sys.platform != "darwin":
            parser.error("The CLI pilot uses the macOS snapshot digest attribute.")
        initialize(args.root, args.reader_gid, pilot=pilot)
    elif args.command == "publish-pilot":
        print(pilot_publish(args.root, entries=args.approved_export))
    elif args.command == "rollback-pilot":
        print(pilot_publish(args.root, generation=args.still_approved_generation))
    elif args.command == "install-vscode":
        install_vscode(args.root)
    elif args.command in ("install-search-command", "install-editor-search-command"):
        install_search_command(
            args.root, args.node, args.node_sha256, editor=args.command == "install-editor-search-command",
        )
    elif args.command in ("activate-editor-search-command", "deactivate-editor-search-command"):
        set_editor_release_active(args.root, args.command == "activate-editor-search-command")
    elif args.command == "publish":
        print(publish(args.root, revision={"initial": 1, "refreshed": 2}[args.revision]))
    else:
        print(publish(args.root, generation=args.generation))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, sqlite3.Error, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
