#!/usr/bin/env python3
"""Install the `ccscribe` shortcut: copy `templates/ccscribe` to `~/.local/bin/ccscribe` with
mode 755. On Windows also copy `ccscribe.cmd`, because cmd and PowerShell cannot run the sh
script, which serves Git Bash there. A file already there (even a broken symlink) is left alone
and named on stderr with exit 1; a missing one is still installed next to it.
It writes to the user's home, so it takes no --root.

CLI: shortcut.py"""
from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

TEMPLATES = Path(__file__).resolve().parent.parent.parent / "templates"


def main() -> int:
    bindir = Path.home() / ".local" / "bin"
    bindir.mkdir(parents=True, exist_ok=True)
    names = ["ccscribe", "ccscribe.cmd"] if sys.platform == "win32" else ["ccscribe"]
    installed = []
    for name in names:
        target = bindir / name
        if os.path.lexists(target):
            print(f"shortcut: {target} already exists; left untouched", file=sys.stderr)
            continue
        shutil.copyfile(TEMPLATES / name, target)
        target.chmod(0o755)
        installed.append(str(target))
    if installed:
        print(json.dumps({"installed": installed}))
    return 0 if len(installed) == len(names) else 1


if __name__ == "__main__":
    sys.exit(main())
