"""Check the pending store's macOS filesystem boundary without opening SQLite."""

import ctypes
import errno
import os
from pathlib import PurePath
import stat
import sys


libc = ctypes.CDLL(None, use_errno=True)
libc.acl_get_fd.argtypes = [ctypes.c_int]
libc.acl_get_fd.restype = ctypes.c_void_p
libc.acl_free.argtypes = [ctypes.c_void_p]
libc.acl_get_entry.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)]
libc.acl_get_tag_type.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
libc.acl_get_permset_mask_np.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint64)]

# Darwin sys/fcntl.h and sys/acl.h. Event-only descriptors do not open file data.
OPEN_METADATA = 0x8000 | os.O_NOFOLLOW
ACL_NEXT_ENTRY = -1
ACL_ALLOW = 1
ACL_DENY = 2
# List, search, read attributes, read extended attributes, read security, synchronize.
ANCESTOR_READ_PERMISSIONS = sum(1 << bit for bit in (1, 3, 7, 9, 11, 20))


def require_safe_acl(fd, *, ancestor=False):
    ctypes.set_errno(0)
    acl = libc.acl_get_fd(fd)
    if not acl:
        if ctypes.get_errno() == errno.ENOENT:
            return  # Darwin reports no extended ACL on this open object.
        raise OSError("Unable to inspect the queue ACL.")

    try:
        entry = ctypes.c_void_p()
        index = 0  # ACL_FIRST_ENTRY
        while libc.acl_get_entry(acl, index, ctypes.byref(entry)) == 0:
            if not ancestor:
                raise ValueError("Private queue objects must have no extended ACL entries.")
            tag = ctypes.c_int()
            if libc.acl_get_tag_type(entry, ctypes.byref(tag)) != 0 or tag.value not in (ACL_ALLOW, ACL_DENY):
                raise OSError("Unable to classify the ancestor ACL entry.")
            if tag.value == ACL_ALLOW:
                mask = ctypes.c_uint64()
                if libc.acl_get_permset_mask_np(entry, ctypes.byref(mask)) != 0:
                    raise OSError("Unable to read the ancestor ACL permissions.")
                if mask.value & ~ANCESTOR_READ_PERMISSIONS:
                    raise ValueError("An ancestor ACL grants more than read and traverse access.")
            index = ACL_NEXT_ENTRY
        if ctypes.get_errno() != errno.EINVAL:
            raise OSError("Unable to read all ACL entries.")
    finally:
        libc.acl_free(acl)


def check_objects(directory_fd, uid, names):
    for name in names:
        try:
            fd = os.open(name, OPEN_METADATA, dir_fd=directory_fd)
        except FileNotFoundError:
            # A fresh store has no database. A committing worker may unlink its journal.
            continue
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o600:
                raise ValueError("Unexpected queue object type, owner, or mode.")
            require_safe_acl(fd)
        finally:
            os.close(fd)


def check_directory(directory, names):
    uid = os.geteuid()
    anchor, *parts = PurePath(directory).parts
    if anchor != "/" or not parts or ".." in parts:
        raise ValueError("Expected an absolute worker directory.")

    # Check ancestors from the root down. Open each child relative to its
    # verified parent so unsafe permissions in a subtree cannot redirect the check.
    fd = os.open(anchor, OPEN_METADATA | os.O_DIRECTORY)
    try:
        for part in parts:
            info = os.fstat(fd)
            mode = stat.S_IMODE(info.st_mode)
            root_sticky = info.st_uid == 0 and mode & stat.S_ISVTX
            if info.st_uid not in (0, uid) or (mode & 0o022 and not root_sticky):
                raise ValueError("Queue ancestor is outside the worker boundary.")
            require_safe_acl(fd, ancestor=True)
            child = os.open(part, OPEN_METADATA | os.O_DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        info = os.fstat(fd)
        if info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o700:
            raise ValueError("Queue directory must be worker-owned and private.")
        require_safe_acl(fd)
        check_objects(fd, uid, names)
    finally:
        os.close(fd)


if __name__ == "__main__":
    try:
        names = ("review-policy.json",) if sys.argv[2:] == ["--review-policy"] else (
            "pending.sqlite3", "pending.sqlite3-journal"
        )
        check_directory(sys.argv[1], names)
    except (OSError, ValueError):
        sys.exit(1)
