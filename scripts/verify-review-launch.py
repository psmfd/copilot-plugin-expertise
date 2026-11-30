"""Verify the protected macOS review installation before starting Node as root."""

import ctypes
import errno
import os
from pathlib import Path
import stat
import sys


PYTHON = "/usr/bin/python3"
LAUNCHER = "scripts/review-pending.mjs"
DEPLOYED_FILES = (
    "node",
    "scripts/verify-review-launch.py",
    LAUNCHER,
    "scripts/operator-review-terminal.mjs",
    "extensions/expertise/operator-review.mjs",
    "extensions/expertise/candidate-contract.mjs",
    "extensions/expertise/pending-database.mjs",
    "extensions/expertise/pending-store-macos-acl.py",
)

# Darwin O_EVTONLY permits metadata inspection without opening file data.
METADATA = 0x8000 | os.O_NOFOLLOW
# List/read, search, read attributes, read extended attributes, read security, synchronize.
READ_PERMISSIONS = sum(1 << bit for bit in (1, 3, 7, 9, 11, 20))

libc = ctypes.CDLL(None, use_errno=True)
libc.acl_get_fd.argtypes = [ctypes.c_int]
libc.acl_get_fd.restype = ctypes.c_void_p
libc.acl_free.argtypes = [ctypes.c_void_p]
libc.acl_get_entry.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)]
libc.acl_get_tag_type.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
libc.acl_get_permset_mask_np.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint64)]


def check_acl(fd):
    ctypes.set_errno(0)
    acl = libc.acl_get_fd(fd)
    if not acl:
        if ctypes.get_errno() == errno.ENOENT:
            return
        raise OSError("ACL inspection failed.")
    try:
        entry = ctypes.c_void_p()
        index = 0  # ACL_FIRST_ENTRY
        while libc.acl_get_entry(acl, index, ctypes.byref(entry)) == 0:
            tag = ctypes.c_int()
            if libc.acl_get_tag_type(entry, ctypes.byref(tag)) != 0 or tag.value not in (1, 2):
                raise OSError("ACL entry inspection failed.")
            if tag.value == 1:  # ACL_EXTENDED_ALLOW
                mask = ctypes.c_uint64()
                if libc.acl_get_permset_mask_np(entry, ctypes.byref(mask)) != 0 or mask.value & ~READ_PERMISSIONS:
                    raise ValueError("Unsafe ACL permissions.")
            index = -1  # ACL_NEXT_ENTRY
        if ctypes.get_errno() != errno.EINVAL:
            raise OSError("ACL inspection incomplete.")
    finally:
        libc.acl_free(acl)


def check_object(fd, *, directory, executable=False):
    info = os.fstat(fd)
    expected_type = stat.S_ISDIR if directory else stat.S_ISREG
    if info.st_uid != 0 or info.st_mode & 0o7022 or not expected_type(info.st_mode):
        raise ValueError("Unsafe installation path.")
    if not directory and (info.st_nlink != 1 or (executable and not info.st_mode & stat.S_IXUSR)):
        raise ValueError("Unsafe installation file.")
    check_acl(fd)


def check_path(path, *, executable=False):
    root, *parts = path.parts
    if root != "/" or not parts or ".." in parts:
        raise ValueError("Expected a canonical absolute path.")
    fd = os.open(root, METADATA | os.O_DIRECTORY)
    try:
        check_object(fd, directory=True)
        for part in parts[:-1]:
            child = os.open(part, METADATA | os.O_DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
            check_object(fd, directory=True)
        child = os.open(parts[-1], METADATA, dir_fd=fd)
        try:
            check_object(child, directory=False, executable=executable)
        finally:
            os.close(child)
    finally:
        os.close(fd)


def main():
    entry = Path(__file__)
    command = f"{PYTHON} -I -B {entry}"
    reviewer = os.environ.get("SUDO_UID", "")
    if (sys.platform != "darwin" or os.getuid() != 0 or os.geteuid() != 0 or len(sys.argv) != 1
            or not sys.flags.isolated or not sys.flags.dont_write_bytecode
            or os.environ.get("SUDO_COMMAND") != command
            or not reviewer.isascii() or not reviewer.isdecimal()
            or not sys.stdin.isatty() or not sys.stdout.isatty()):
        raise ValueError("Review requires an authorized operator terminal.")

    install = entry.parent.parent
    for relative in DEPLOYED_FILES:
        check_path(install / relative, executable=relative == "node")

    node = str(install / "node")
    os.chdir("/")
    os.execve(node, [node, str(install / LAUNCHER)], {
        "LC_ALL": "C", "SUDO_UID": reviewer, "SUDO_COMMAND": command,
    })


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError):
        print("Operator review is unavailable or unauthorized.", file=sys.stderr)
        sys.exit(2)
