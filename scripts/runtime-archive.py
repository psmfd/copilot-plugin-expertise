"""Inspect an authenticated Node archive without extracting archive paths."""
import gzip
import hashlib
import os
from pathlib import Path
import stat
import sys
import tarfile
import tempfile

MIB = 1024 * 1024
ALIASES = {
    "bin/corepack": "../lib/node_modules/corepack/dist/corepack.js",
    "bin/npm": "../lib/node_modules/npm/bin/npm-cli.js",
    "bin/npx": "../lib/node_modules/npm/bin/npx-cli.js",
}


def require(condition):
    if not condition:
        raise ValueError("Invalid runtime archive")


def copy_bounded(source, destination, limit):
    digest = hashlib.sha256()
    size = 0
    while chunk := source.read(65536):
        size += len(chunk)
        require(size <= limit)
        digest.update(chunk)
        destination.write(chunk)
    require(size > 0)
    destination.seek(0)
    return digest.hexdigest()


def inventory(archive, prefix):
    selected = {}
    seen = set()
    for entry in archive:
        parts = entry.name.split("/")
        require(parts[0] == prefix and all(p not in ("", ".", "..") for p in parts))
        require(entry.name.isascii() and entry.name.isprintable() and "\\" not in entry.name)
        require(len(entry.name) <= 512 and len(seen) < 20000 and entry.name.lower() not in seen)
        seen.add(entry.name.lower())
        name = "/".join(parts[1:])
        require(0 <= entry.size <= 160 * MIB and not entry.issparse())
        if name in ALIASES:
            require(entry.issym() and entry.linkname == ALIASES[name] and entry.size == 0)
        elif name in ("bin/node", "LICENSE"):
            require(entry.isfile() and entry.size > 0)
            if name == "bin/node":
                require(entry.mode & 0o100 and not entry.mode & 0o7022)
            else:
                require(entry.size <= MIB)
            selected[name] = entry
        elif name in ("", "bin"):
            require(entry.isdir())
        else:
            require(not name.startswith("bin/") and (entry.isfile() or entry.isdir()))
    require(len(selected) == 2)
    return selected


def unpack(path, expected, output):
    require(path.name.endswith(".tar.gz"))
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as source, tempfile.TemporaryFile() as snapshot:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
        require(copy_bounded(source, snapshot, 96 * MIB) == expected)
        with gzip.GzipFile(fileobj=snapshot, mode="rb") as data, tempfile.TemporaryFile() as raw:
            copy_bounded(data, raw, 384 * MIB)
            with tarfile.open(fileobj=raw, mode="r:") as archive:
                files = inventory(archive, path.name[:-7])
                for name, entry in files.items():
                    with archive.extractfile(entry) as content, (output / name).open("xb") as dest:
                        copy_bounded(content, dest, entry.size)


if __name__ == "__main__":
    unpack(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]))
