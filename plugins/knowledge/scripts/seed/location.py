#!/usr/bin/env python3
"""Choose where the knowledge base lives, before anything is seeded: write
`.claude/knowledge.json` = {"dir": "<dir>"}, a path relative to the project root. The default,
`.claude/knowledge`, needs no pointer, so choosing it removes one. Exit 1, changing nothing,
when the directory is unusable or when a scope already has a base somewhere else: moving
committed files is the user's step.

CLI: location.py --root R --dir DIR"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import lib  # noqa: E402
import paths  # noqa: E402


def existing_bases(root: Path, rel: Path) -> list:
    """The knowledge directories under `root` that hold any file, relative to it."""
    found = [scope / rel for scope in lib.scope_roots(root)]
    return [d.relative_to(root).as_posix() for d in found
            if d.is_dir() and any(p.is_file() for p in d.rglob("*"))]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=None)
    ap.add_argument("--dir", required=True)
    args = ap.parse_args()
    root = paths.project_root(args.root)
    try:
        new = paths.clean_dir(args.dir)
    except ValueError as exc:
        print(f"location: {exc}", file=sys.stderr)
        return 1
    pointer = root / paths.POINTER_REL
    current = paths.kb_rel(root)
    if new != current:
        bases = existing_bases(root, current)
        if bases:
            print(f"location: a knowledge base already exists in {', '.join(bases)}. Move each one "
                  f"to {new.as_posix()} under the same scope with `git mv`, then set `dir` in "
                  f"{paths.POINTER_REL.as_posix()} by hand. Nothing was changed.", file=sys.stderr)
            return 1
        if new == paths.KB_REL:
            pointer.unlink()
        else:
            pointer.parent.mkdir(parents=True, exist_ok=True)
            pointer.write_text(json.dumps({"dir": new.as_posix()}) + "\n", encoding="utf-8")
    print(json.dumps({"dir": new.as_posix()}))
    return 0


if __name__ == "__main__":
    sys.exit(paths.cli(main))
