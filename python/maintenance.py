#!/usr/bin/env python3
"""Tarefas auxiliares de manutenção do Video Downloader (somente biblioteca padrão).

Uso:
  python3 maintenance.py check-tools
  python3 maintenance.py disk-report --dir /app/storage
  python3 maintenance.py purge-old --dir /app/storage --max-age-minutes 120 [--dry-run]
  python3 maintenance.py update-ytdlp

O yt-dlp precisa ser atualizado com frequência: TikTok e Instagram mudam e versões antigas deixam de funcionar.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path


def _version(cmd: list[str]) -> str | None:
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=15, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if out.returncode != 0:
        return None
    return (out.stdout or out.stderr).strip().splitlines()[0] if (out.stdout or out.stderr).strip() else ""


def check_tools() -> dict[str, str | None]:
    return {
        "yt-dlp": _version(["yt-dlp", "--version"]),
        "ffmpeg": _version(["ffmpeg", "-version"]),
        "ffprobe": _version(["ffprobe", "-version"]),
    }


def disk_report(directory: Path) -> dict[str, float | int]:
    directory.mkdir(parents=True, exist_ok=True)
    usage = shutil.disk_usage(directory)
    used_by_app = sum(f.stat().st_size for f in directory.rglob("*") if f.is_file())
    return {
        "total_mb": usage.total // 1048576,
        "free_mb": usage.free // 1048576,
        "free_percent": round(usage.free * 100 / usage.total, 1),
        "storage_dir_mb": used_by_app // 1048576,
    }


def purge_old(directory: Path, max_age_minutes: int, dry_run: bool = False, now: float | None = None) -> list[str]:
    """Remove subpastas de jobs (files/<id> e tmp/<id>) mais antigas que o limite.

    Só mexe em pastas de primeiro nível dentro de `files/` e `tmp/`; nunca segue links simbólicos.
    """
    if max_age_minutes < 1:
        raise ValueError("max_age_minutes deve ser >= 1")
    cutoff = (now if now is not None else time.time()) - max_age_minutes * 60
    removed: list[str] = []
    root = directory.resolve()
    for sub in ("files", "tmp"):
        base = root / sub
        if not base.is_dir():
            continue
        for entry in base.iterdir():
            if entry.is_symlink() or not entry.is_dir():
                continue
            resolved = entry.resolve()
            if base not in resolved.parents:
                continue  # proteção extra contra escapes
            if entry.stat().st_mtime < cutoff:
                removed.append(str(entry.relative_to(root)))
                if not dry_run:
                    shutil.rmtree(entry, ignore_errors=True)
    return removed


def update_ytdlp() -> int:
    before = _version(["yt-dlp", "--version"])
    cmd = [sys.executable, "-m", "pip", "install", "--upgrade", "--no-cache-dir", "yt-dlp"]
    proc = subprocess.run(cmd, check=False)
    after = _version(["yt-dlp", "--version"])
    print(json.dumps({"before": before, "after": after, "pip_exit": proc.returncode}))
    return proc.returncode


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check-tools")
    d = sub.add_parser("disk-report")
    d.add_argument("--dir", required=True, type=Path)
    o = sub.add_parser("purge-old")
    o.add_argument("--dir", required=True, type=Path)
    o.add_argument("--max-age-minutes", type=int, default=120)
    o.add_argument("--dry-run", action="store_true")
    sub.add_parser("update-ytdlp")
    args = p.parse_args(argv)

    if args.cmd == "check-tools":
        tools = check_tools()
        print(json.dumps(tools, indent=2))
        return 0 if all(tools.values()) else 1
    if args.cmd == "disk-report":
        print(json.dumps(disk_report(args.dir), indent=2))
        return 0
    if args.cmd == "purge-old":
        removed = purge_old(args.dir, args.max_age_minutes, args.dry_run)
        print(json.dumps({"dry_run": args.dry_run, "removed": removed}, indent=2))
        return 0
    return update_ytdlp()


if __name__ == "__main__":
    raise SystemExit(main())
