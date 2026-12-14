"""Inspect inherited descriptor 3 for unprivileged tests only."""
import os
from pathlib import Path
import runpy
import sys

if sys.platform == "darwin":
    helper = Path(__file__).resolve().parents[1] / "extensions/expertise/pending-store-macos-acl.py"
    runpy.run_path(str(helper))["require_safe_acl"](3, ancestor=sys.argv[1] == "true")
elif sys.platform == "linux":
    if {"system.posix_acl_access", "system.posix_acl_default"} & set(os.listxattr(3)):
        sys.exit(1)
else:
    sys.exit(1)
