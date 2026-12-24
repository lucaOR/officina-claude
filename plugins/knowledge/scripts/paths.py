#!/usr/bin/env python3
"""Where the project is: the one place any knowledge script learns its root.

The engine ships inside a plugin, so a script's own location says nothing about the
project it serves. The root comes from an explicit argument, else $CLAUDE_PROJECT_DIR,
else the working directory, and is then lifted to the enclosing superproject when the
start is a submodule.

It is also the one place that knows where the knowledge base sits inside the project:
`.claude/knowledge`, or the directory named by the committed pointer file
`.claude/knowledge.json` (kb_rel)."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

KB_REL = Path(".claude") / "knowledge"
POINTER_REL = Path(".claude") / "knowledge.json"


class NotInGit(RuntimeError):
    """The directory is not inside any git work tree."""


class PointerError(ValueError):
    """`.claude/knowledge.json` exists but does not name a usable directory."""


def clean_dir(value) -> Path:
    """`value` as a normalized directory relative to the project root. ValueError when it is
    not one: empty, absolute, climbing out with `..`, the root itself, or inside `.git`."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("`dir` must be a non-empty string")
    text = value.strip().replace("\\", "/")
    rel = PurePosixPath(text)
    if rel.is_absolute() or re.match(r"[A-Za-z]:", text):
        raise ValueError(f"`dir` must be relative to the project root, not {value!r}")
    if ".." in rel.parts or not rel.parts or rel.parts[0].lower() == ".git":
        raise ValueError(f"`dir` must be a directory inside the project, not {value!r}")
    return Path(*rel.parts)


def kb_rel(project: str | Path) -> Path:
    """The knowledge base directory of `project`, relative to it: the `dir` of
    `.claude/knowledge.json`, else `.claude/knowledge`. Every scope of the project keeps its
    registry at this same path under its own root. An unusable pointer raises PointerError
    rather than meaning the default, because a queue push would then start a second base."""
    pointer = Path(project) / POINTER_REL
    try:
        text = pointer.read_text(encoding="utf-8")
    except (FileNotFoundError, NotADirectoryError):
        return KB_REL
    except (OSError, UnicodeDecodeError) as exc:
        raise PointerError(f"{pointer}: {exc}") from None
    try:
        data = json.loads(text)
        if not isinstance(data, dict):
            raise ValueError('expected {"dir": "<path>"}')
        return clean_dir(data.get("dir"))
    except ValueError as exc:
        raise PointerError(f"{pointer}: {exc}") from None


def cli(main) -> int:
    """Run a script's `main`; a broken pointer costs one stderr line and exit 1."""
    try:
        return main()
    except PointerError as exc:
        print(f"knowledge: {exc}", file=sys.stderr)
        return 1


def _git(start: Path, *args: str) -> str:
    try:
        proc = subprocess.run(["git", "-C", str(start), *args],
                              capture_output=True, text=True)
    except OSError:
        return ""
    return proc.stdout.strip() if proc.returncode == 0 else ""


def project_root(explicit: str | Path | None = None) -> Path:
    """Explicit argument wins. Otherwise start at $CLAUDE_PROJECT_DIR or the cwd: a plain
    repository (`.git` is a directory) is its own root without spawning git; else the
    superproject, then the toplevel, then the start itself when git knows nothing."""
    if explicit:
        return Path(explicit).resolve()
    start = Path(os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()).resolve()
    if (start / ".git").is_dir():
        return start
    for query in ("--show-superproject-working-tree", "--show-toplevel"):
        out = _git(start, "rev-parse", query)
        if out:
            return Path(out).resolve()
    return start


def has_knowledge(root: Path) -> bool:
    return (Path(root) / kb_rel(root)).is_dir()


def skip_without_knowledge(root: Path, tool: str, rel: str | Path | None = None) -> bool:
    """True, after one stderr line, when `root` has no knowledge base. Callers return
    straight away so a project that never adopted the plugin sees a clean exit 0. A broken
    pointer ends the script with one line instead. `rel` is the project's directory when
    `root` is one of its services."""
    try:
        rel = Path(rel) if rel is not None else kb_rel(root)
    except PointerError as exc:
        raise SystemExit(f"{tool}: {exc}") from None
    if (Path(root) / rel).is_dir():
        return False
    print(f"{tool}: no {rel.as_posix()}/ in {root}; nothing to do", file=sys.stderr)
    return True


def main_worktree(root: Path) -> Path:
    """The main worktree of the repository `root` belongs to: the parent of git's common
    dir when that is a `.git` directory that exists here; otherwise (not git, unreachable,
    submodule) `root` itself."""
    base = Path(root)
    common = _git(base, "rev-parse", "--git-common-dir")
    if common:
        cpath = Path(common)
        cpath = (cpath if cpath.is_absolute() else base / cpath).resolve()
        if cpath.name == ".git" and cpath.is_dir():
            return cpath.parent
    return base


def local_dir(root: Path, create: bool = True) -> Path:
    """Per-machine state: the queue, its lock and the telemetry. $KNOWLEDGE_LOCAL_DIR wins;
    else `.local` in the knowledge base of the main worktree (main_worktree), found through
    that worktree's own pointer, so every linked worktree feeds one queue. With `create` the directory exists and ignores itself
    from git."""
    env = os.environ.get("KNOWLEDGE_LOCAL_DIR")
    if env:
        path = Path(env)
    else:
        main = main_worktree(root)
        path = main / kb_rel(main) / ".local"
    if create:
        path.mkdir(parents=True, exist_ok=True)
        ignore = path / ".gitignore"
        if not ignore.exists():
            ignore.write_text("*\n", encoding="utf-8")
    return path


def metrics_file(root: Path, name: str) -> Path:
    """`<local dir>/metrics/<name>`, its directory created."""
    path = local_dir(root) / "metrics" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def git_context(cwd: Path | None = None) -> tuple[Path, str | None]:
    """(project root, service name). A submodule reports its superproject and its own
    name; a repository whose parent directory holds the knowledge base reports the
    parent and its own name; anything else is its own root with no service."""
    start = Path(cwd) if cwd is not None else Path.cwd()
    top = _git(start, "rev-parse", "--show-toplevel")
    if not top:
        raise NotInGit(f"{start} is not inside a git work tree")
    top_path = Path(top).resolve()
    sup = _git(start, "rev-parse", "--show-superproject-working-tree")
    if sup:
        return Path(sup).resolve(), top_path.name
    if has_knowledge(top_path.parent):
        return top_path.parent, top_path.name
    return top_path, None


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["kb-dir"] or (len(args) == 3 and args[:2] == ["kb-dir", "--root"]):
        print(kb_rel(project_root(args[2] if len(args) == 3 else None)).as_posix())
        return 0
    if args != ["git-context"]:
        print("usage: paths.py git-context | kb-dir [--root R]", file=sys.stderr)
        return 2
    try:
        root, service = git_context()
    except NotInGit:
        return 1
    print(f"{root}\t{service or ''}")
    return 0


if __name__ == "__main__":
    sys.exit(cli(main))
