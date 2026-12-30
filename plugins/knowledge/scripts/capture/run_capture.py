#!/usr/bin/env python3
"""Detached capture runner: transcript -> extractor -> duplicate check -> queue. Always exits 0.

Spawned by hooks/capture-session-end.py. Any failure is appended to
<local dir>/capture.log and never surfaces to a session.
"""
import argparse
import re
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(SCRIPTS / "kb"))

from capture import dedupe  # noqa: E402
from capture.confidence import theme_vocab  # noqa: E402
from capture.enqueue import enqueue  # noqa: E402
from capture.extract import extract  # noqa: E402
from capture.prepare import prepare_input  # noqa: E402


def _log(root, text):
    if root is None:
        return
    try:
        import paths
        log = paths.local_dir(Path(root)) / "capture.log"
        with open(log, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now(timezone.utc).isoformat()} {text}\n")
    except Exception:
        pass


def _project_dir(root):
    """Where Claude Code files the project's transcripts (slug = root with every
    non-alphanumeric character replaced by '-')."""
    slug = re.sub(r"[^A-Za-z0-9]", "-", str(Path(root).resolve()))
    return Path.home() / ".claude" / "projects" / slug


def _session_transcript(root, session):
    """`<project dir>/<session>.jsonl`, or None when that file does not exist."""
    path = _project_dir(root) / f"{session}.jsonl"
    return path if path.is_file() else None


def _newest_transcript(root):
    """Newest session .jsonl of the project. Returns None when there is none."""
    files = list(_project_dir(root).glob("*.jsonl"))
    return max(files, key=lambda f: f.stat().st_mtime) if files else None


def main(argv):
    root = None
    try:
        ap = argparse.ArgumentParser()
        ap.add_argument("--session")
        ap.add_argument("--transcript")
        ap.add_argument("--root", required=True)
        ap.add_argument("--mode", default="auto")
        args = ap.parse_args(argv)
        root = args.root
        if args.session and not re.fullmatch(r"[A-Za-z0-9_-]+", args.session):
            return 0
        if not args.transcript and args.session:
            found = _session_transcript(root, args.session)
            if found is None:
                _log(root, f"no transcript for session {args.session}")
                return 0
            args.transcript = str(found)
        elif not args.transcript:
            newest = _newest_transcript(root)
            if newest is None:
                _log(root, "no transcript found for this project")
                return 0
            args.transcript = str(newest)
            args.session = newest.stem
        if not args.session:
            return 0
        if not re.fullmatch(r"[A-Za-z0-9_-]+", args.session):
            return 0
        from kb import kb_lease, kb_queue
        handoff = Path.home() / ".claude" / "handoff" / f"{args.session}.md"
        _, text, user_text = prepare_input(
            args.transcript, handoff if handoff.is_file() else None, args.mode)
        if not text:
            return 0
        if not user_text:
            _log(root, "no typed user turn; extractor skipped")
            return 0
        queued, _skipped = kb_queue.scan(root)
        rows = extract(text, theme_vocab(queued), user_text=user_text,
                       log=lambda m: _log(root, m))
        lease = kb_lease.status(Path(root))
        if lease and lease["fresh"]:
            # A /kb run consumes a row by id after the user approved it, so a repeat folded into
            # that row now would disappear unseen. The rows queue as new instead.
            verdicts = None
        else:
            queued, _skipped = kb_queue.scan(root)  # the extractor call took a while
            verdicts = dedupe.check(rows, queued, log=lambda m: _log(root, m))
        enqueue(rows, args.session, root, verdicts=verdicts)
    except BaseException:
        _log(root, traceback.format_exc().strip().replace("\n", " | "))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
