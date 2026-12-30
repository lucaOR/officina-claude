"""Label each extracted row against the queue: new, a repeat, or a contradiction.

Plain word matching picks the queued rows worth comparing and Haiku decides. Word matching alone
is not enough to decide: two rows that contradict each other share most of their words.
"""
import math
import re
from pathlib import Path

from capture import haiku

CANDIDATES = 5
TIMEOUT = 60
NEW = ("new", None)
PROMPT = Path(__file__).with_name("dedupe_prompt.txt")
STOP = frozenset(
    "the a an and or of to in on for is are be it its by with not that this from as at must "
    "should when into only rather than which so if no any each uses use used was were has have "
    "can user".split())


def _words(*parts):
    """The distinct words of `parts`, lowercased, without stop words and common endings."""
    out = set()
    for word in re.findall(r"[^\W_]+", " ".join(p for p in parts if isinstance(p, str)).lower()):
        if word in STOP or len(word) < 2:
            continue
        for suffix in ("ing", "ed", "es", "s"):
            if word.endswith(suffix) and len(word) - len(suffix) > 3:
                word = word[:-len(suffix)]
                break
        out.add(word)
    return out


def _candidates(rows, queued):
    """The queued rows closest to any of `rows`, CANDIDATES for each, in queue order."""
    pool = []
    for q in queued:
        if isinstance(q.get("id"), str) and isinstance(q.get("text"), str):
            meta = q.get("meta")
            theme = meta.get("theme") if isinstance(meta, dict) else None
            pool.append((q, _words(q["text"], theme)))
    picked = set()
    for r in rows:
        words = _words(r["statement"], r["theme"])
        scored = [(len(words & other) / math.sqrt(len(words) * len(other)), -i)
                  for i, (_, other) in enumerate(pool) if words & other]
        picked.update(-i for _, i in sorted(scored, reverse=True)[:CANDIDATES])
    return [pool[i][0] for i in sorted(picked)]


def _lines(prefix, texts):
    return "\n".join(f"{prefix}{i}: {' '.join(t.split())}" for i, t in enumerate(texts, 1))


def check(rows, queued, *, runner=None, log=None):
    """One (label, match) per row of `rows`. `match` is the id of a queued row, or the index of an
    earlier row of `rows`. Any failure, and any answer that does not make sense, gives
    ("new", None), because a repeat in the queue costs less than a lost row."""
    verdicts = [NEW] * len(rows)
    try:
        found = _candidates(rows, queued)
        if not found and len(rows) < 2:
            return verdicts
        prompt = (PROMPT.read_text(encoding="utf-8")
                  + "\nEXISTING entries:\n" + _lines("Q", [q["text"] for q in found])
                  + "\n\nNEW rows:\n" + _lines("N", [r["statement"] for r in rows]) + "\n")
        proc = haiku.ask(prompt, timeout=TIMEOUT, runner=runner)
        if proc.returncode != 0:
            haiku.note(log, f"duplicate check failed: exit {proc.returncode}: "
                            f"{(proc.stderr or '')[:200]!r}")
            return verdicts
        answers = haiku.first_list(proc.stdout)
        if not answers:
            haiku.note(log, f"duplicate check failed: no verdicts in {proc.stdout[:200]!r}")
            return verdicts
        ids = {f"Q{i}": q["id"] for i, q in enumerate(found, 1)}
        by_row = {str(a.get("row")): a for a in answers if isinstance(a, dict)}
        for i in range(len(rows)):
            answer = by_row.get(f"N{i + 1}", {})
            match = ids.get(str(answer.get("match")))
            if answer.get("label") in ("repeat", "supersede") and match is not None:
                verdicts[i] = (answer["label"], match)
            ids[f"N{i + 1}"] = i  # only the rows after this one may point at it
        return verdicts
    except Exception as exc:
        haiku.note(log, f"duplicate check failed: {type(exc).__name__}: {str(exc)[:200]}")
        return [NEW] * len(rows)
