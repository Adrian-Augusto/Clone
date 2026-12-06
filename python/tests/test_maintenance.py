import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import maintenance  # noqa: E402


class PurgeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        for sub in ("files", "tmp"):
            (self.root / sub).mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def _dir(self, sub, name, age_min):
        d = self.root / sub / name
        d.mkdir()
        (d / "video.mp4").write_bytes(b"x")
        t = time.time() - age_min * 60
        os.utime(d, (t, t))
        return d

    def test_removes_only_old_job_dirs(self):
        old = self._dir("files", "old-job", 500)
        fresh = self._dir("files", "fresh-job", 1)
        old_tmp = self._dir("tmp", "old-tmp", 500)
        removed = maintenance.purge_old(self.root, 120)
        self.assertCountEqual(removed, ["files/old-job", "tmp/old-tmp"])
        self.assertFalse(old.exists())
        self.assertFalse(old_tmp.exists())
        self.assertTrue(fresh.exists())

    def test_dry_run_keeps_everything(self):
        old = self._dir("files", "old-job", 500)
        self.assertEqual(maintenance.purge_old(self.root, 120, dry_run=True), ["files/old-job"])
        self.assertTrue(old.exists())

    def test_never_follows_symlinks_outside(self):
        outside = Path(tempfile.mkdtemp())
        (outside / "precious.txt").write_text("keep")
        t = time.time() - 99999
        link = self.root / "files" / "evil"
        link.symlink_to(outside, target_is_directory=True)
        os.utime(outside, (t, t))
        maintenance.purge_old(self.root, 1)
        self.assertTrue((outside / "precious.txt").exists())

    def test_rejects_invalid_age(self):
        with self.assertRaises(ValueError):
            maintenance.purge_old(self.root, 0)

    def test_ignores_loose_files(self):
        f = self.root / "files" / "loose.txt"
        f.write_text("x")
        os.utime(f, (1, 1))
        self.assertEqual(maintenance.purge_old(self.root, 1), [])
        self.assertTrue(f.exists())


class ReportTests(unittest.TestCase):
    def test_disk_report_fields(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "a.bin").write_bytes(b"0" * 2_000_000)
            r = maintenance.disk_report(Path(d))
            self.assertGreater(r["total_mb"], 0)
            self.assertGreaterEqual(r["storage_dir_mb"], 1)
            self.assertTrue(0 <= r["free_percent"] <= 100)

    def test_check_tools_reports_missing_as_none(self):
        self.assertIsNone(maintenance._version(["definitely-not-a-real-binary-xyz"]))


if __name__ == "__main__":
    unittest.main()
