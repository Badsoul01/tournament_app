#!/usr/bin/env python3
"""Prepare/check a PWA release without changing the service worker lifecycle.

Usage:
  python scripts/build_pwa_release.py --bump
  python scripts/build_pwa_release.py --check

Run --bump once per release on the development branch, commit the generated
release.js/sw.js/index.html changes and cherry-pick the commit onto staging.
"""

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OFFLINE = ROOT / "app" / "static" / "offline"
RELEASE = OFFLINE / "release.js"
WORKER = OFFLINE / "sw.js"
BUILDER = ROOT / "scripts" / "build_offline_html.py"

RELEASE_PATTERN = re.compile(r'(?m)^(self\.PWA_RELEASE\s*=\s*["\'])v(\d+)(["\']\s*;)\s*$')
WORKER_PATTERN = re.compile(r'\A// v(\d+)([^\r\n]*)')


def current_version():
    release_text = RELEASE.read_text(encoding="utf-8")
    worker_text = WORKER.read_text(encoding="utf-8")
    release = RELEASE_PATTERN.search(release_text)
    worker = WORKER_PATTERN.search(worker_text)
    if release is None or worker is None:
        raise ValueError("Neznámý formát release.js nebo prvního verzovacího komentáře sw.js")
    if release_text.count("self.PWA_RELEASE") != 1:
        raise ValueError("release.js musí obsahovat právě jedno přiřazení PWA_RELEASE")
    if 'importScripts("./release.js")' not in worker_text:
        raise ValueError("sw.js nenačítá release.js očekávaným způsobem")
    if '"st-offline-flask-shell-pwa-" + self.PWA_RELEASE' not in worker_text:
        raise ValueError("sw.js nevytváří cache podle PWA_RELEASE")
    if int(release.group(2)) != int(worker.group(1)):
        raise ValueError("Nesouhlasí číslo verze v release.js a sw.js")
    return int(release.group(2)), release_text, worker_text


def run_builder(check):
    cmd = [sys.executable, str(BUILDER)]
    if check:
        cmd.append("--check")
    subprocess.run(cmd, check=True, cwd=ROOT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--bump", action="store_true", help="Sestavit HTML a zvýšit PWA verzi o 1")
    mode.add_argument("--check", action="store_true", help="Jen ověřit aktuální release a HTML; nic neměnit")
    args = parser.parse_args()

    try:
        version, release_text, worker_text = current_version()
        if args.check:
            run_builder(check=True)
            print(f"OK: PWA v{version}, release.js a sw.js souhlasí")
            return 0

        # First verify that HTML partials build cleanly. If this fails, no
        # release/version files are changed.
        run_builder(check=False)
        run_builder(check=True)
        new = version + 1
        revised_release = RELEASE_PATTERN.sub(
            lambda m: f"{m.group(1)}v{new}{m.group(3)}", release_text, count=1
        )
        revised_worker = WORKER_PATTERN.sub(
            lambda m: f"// v{new} - automatic PWA release", worker_text, count=1
        )
        RELEASE.write_text(revised_release, encoding="utf-8")
        WORKER.write_text(revised_worker, encoding="utf-8")
        # Double check; if inconsistent, signal failure rather than claiming success.
        checked, _, _ = current_version()
        if checked != new:
            raise ValueError("Zápis verze se nepodařilo ověřit")
        print(f"OK: PWA v{version} → v{new} (release.js, sw.js; index.html sestaven)")
        print("Nyní zkontroluj git diff a commitni změny. Produkce se nenasazuje automaticky.")
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"CHYBA: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
