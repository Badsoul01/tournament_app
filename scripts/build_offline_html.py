#!/usr/bin/env python3
"""Sestaví offline index.html z lokálních HTML partialů (bez runtime fetch)."""
from pathlib import Path
import argparse
import sys

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "app" / "static" / "offline"
PARTS = (
    "00_head.html",
    "10_startup.html",
    "20_workspace.html",
    "30_tournament_setup.html",
    "40_operations.html",
    "50_scripts.html",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Ověří, že index.html odpovídá partialům")
    args = parser.parse_args()
    generated = b"".join((BASE / "partials" / part).read_bytes() for part in PARTS)
    output = BASE / "index.html"
    if args.check:
        if not output.exists() or output.read_bytes() != generated:
            print("CHYBA: index.html neodpovídá partialům. Spusť python scripts/build_offline_html.py", file=sys.stderr)
            return 1
        print("OK: index.html odpovídá HTML partialům")
        return 0
    if output.exists() and output.read_bytes() == generated:
        print("OK: index.html se nezměnil")
    else:
        output.write_bytes(generated)
        print("Vygenerováno:", output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
