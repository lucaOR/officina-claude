"""Queue extracted rows for /kb review: capped, with each repeat folded into its queued row."""
import json
from datetime import datetime, timezone

from kb import kb_queue


def _norm(s):
    return " ".join(str(s).lower().split())


class _Queued:
    """What the queue file held, plus what this capture has added to it since."""

    def __init__(self, root):
        self.texts = {}  # row id -> its text
        self.seen = {}  # normalised text -> (row id, None without a live row, sessions that said it)
        path = kb_queue.queue_file_path(root)
        if not path.exists():
            return
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(rec, dict) or not isinstance(rec.get("text"), str):
                    continue
                row_id = rec.get("id")
                if rec.get("consumed") or not isinstance(row_id, str):
                    row_id = None
                else:
                    self.texts[row_id] = rec["text"]
                meta = rec["meta"] if isinstance(rec.get("meta"), dict) else {}
                self.add(rec["text"], row_id, meta.get("session"))
                for entry in meta.get("folded") or []:
                    if isinstance(entry, dict):
                        self.add(entry.get("text"), row_id, entry.get("session"))

    def add(self, text, row_id, session):
        self.seen.setdefault(_norm(text), (row_id, set()))[1].add(session)


def _fold(row_id, entry, root):
    try:
        kb_queue.fold(row_id, entry, root=root)
        return True
    except kb_queue.UnknownQueueIdError:  # drained since the queue was read
        return False


def enqueue(rows, session_id, root, *, cap=6, verdicts=None):
    """Push at most `cap` rows and return how many were pushed.

    `verdicts` holds one (label, match) per row, from dedupe.check; without it every row counts as
    new. A "repeat" is folded into the row it matches, with its text and session, and a
    "supersede" is pushed with a `contradicts` link. A match that has left the queue meanwhile
    makes the row new. A row whose normalised text is queued already needs no verdict: it is
    folded when this session has not said it yet, and skipped otherwise."""
    queued = _Queued(root)
    placed = {}  # index in `rows` -> id of the queue row it ended up in
    written = 0
    for i, r in enumerate(rows):
        statement = " ".join(str(r["statement"]).split())
        if not statement:
            continue
        label, match = verdicts[i] if verdicts else ("new", None)
        if isinstance(match, int):
            match = placed.get(match)
        key = _norm(statement)
        if key in queued.seen:
            match, sessions = queued.seen[key]
            if match is None or session_id in sessions:
                placed[i] = match
                continue
            label = "repeat"
        meta = {"session": session_id, "theme": r.get("theme"),
                "scope_guess": r.get("scope_guess"), "kind": r.get("kind"),
                "quote": r.get("quote")}
        if label == "repeat" and match is not None:
            entry = {"text": statement, "ts": datetime.now(timezone.utc).isoformat(), **meta}
            if _fold(match, entry, root):
                placed[i] = match
                queued.add(statement, match, session_id)
                continue
        if written >= cap:
            continue
        meta["source"] = "auto"
        if label == "supersede" and match in queued.texts:
            # The text goes with the id, so the link still says something once that row is drained.
            meta["contradicts"] = {"id": match, "text": queued.texts[match]}
        placed[i] = kb_queue.push(statement, pusher="auto-capture", root=root, meta=meta)
        queued.texts[placed[i]] = statement
        queued.seen[key] = (placed[i], {session_id})
        written += 1
    return written
