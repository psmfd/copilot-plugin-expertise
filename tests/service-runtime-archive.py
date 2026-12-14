"""Disposable archives only. No executable is run."""
import hashlib
import io
from pathlib import Path
import runpy
import tarfile
import tempfile
import unittest

unpack = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/runtime-archive.py"))["unpack"]


class ArchiveTest(unittest.TestCase):
    def simulate(self, extra=None, bad_hash=False):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "fixture.tar.gz"
            (root / "bin").mkdir()
            with tarfile.open(path, "w:gz") as archive:
                for name in ["fixture/bin/node", "fixture/LICENSE", "fixture/lib/excluded"]:
                    entry = tarfile.TarInfo(name)
                    entry.size = 5
                    entry.mode = 0o755
                    archive.addfile(entry, io.BytesIO(b"bytes"))
                if extra:
                    entry = tarfile.TarInfo(extra[0])
                    entry.type = extra[1]
                    entry.linkname = extra[2]
                    archive.addfile(entry)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            try:
                unpack(path, "0" * 64 if bad_hash else digest, root)
            except ValueError:
                self.assertFalse((root / "bin/node").exists())
                self.assertFalse((root / "LICENSE").exists())
                raise
            self.assertEqual((root / "bin/node").read_bytes(), b"bytes")
            self.assertEqual((root / "LICENSE").read_bytes(), b"bytes")
            self.assertEqual(list((root / "bin").iterdir()), [root / "bin/node"])
            self.assertFalse((root / "lib").exists())

    def test_archive(self):
        self.simulate(("fixture/bin/npm", tarfile.SYMTYPE, "../lib/node_modules/npm/bin/npm-cli.js"))
        with self.assertRaises(ValueError):
            self.simulate(bad_hash=True)
        for name in ["/absolute", "other/node", "fixture/../escape", "fixture/bin/node",
                     "fixture/LICENSE", "fixture/license", "fixture/bin/tool", "fixture/a//b"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.simulate((name, tarfile.REGTYPE, ""))
        for kind in [tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.FIFOTYPE, tarfile.CHRTYPE]:
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                self.simulate(("fixture/lib/alias", kind, "fixture/bin/node"))
        with self.assertRaises(ValueError):
            self.simulate(("fixture/bin/npm", tarfile.SYMTYPE, "../../escape"))


if __name__ == "__main__":
    unittest.main()
