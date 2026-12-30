"""Deterministic confidence score and theme vocabulary for queued rows."""
from collections import Counter

LISTED_MIN = 0.35


def _meta(row):
    meta = row.get("meta") if isinstance(row, dict) else None
    return meta if isinstance(meta, dict) else {}


def _entries(row):
    """The row's own meta, then one per repeat folded into it. All carry session, theme, kind."""
    meta = _meta(row)
    folded = meta.get("folded")
    return [meta, *(e for e in (folded if isinstance(folded, list) else []) if isinstance(e, dict))]


def score(row, rows, ledger_hits):
    """0.2 base (quote verified) + ruling bonus + cross-session recurrence + ledger hits.
    A folded repeat counts as if it still had a row of its own, so folding never lowers a score."""
    own = _entries(row)
    total = 0.2
    if any(e.get("kind") == "user-ruling" for e in own):
        total += 0.3
    themes = {e.get("theme") for e in own} - {None, ""}
    others = {e.get("session") for r in rows for e in _entries(r) if e.get("theme") in themes}
    others |= {e.get("session") for e in own}
    others -= {own[0].get("session"), None}
    total += 0.3 * min(len(others), 2) / 2
    total += 0.2 * min(max(int(ledger_hits or 0), 0), 2) / 2
    return total


def theme_vocab(rows, limit=30):
    """Themes by descending count, ties alphabetical; rows without a theme are skipped."""
    counts = Counter(t for t in (e.get("theme") for r in rows for e in _entries(r))
                     if isinstance(t, str) and t)
    return sorted(counts, key=lambda t: (-counts[t], t))[:limit]


def _linked(row):
    link = _meta(row).get("contradicts")
    return link.get("id") if isinstance(link, dict) else None


def main(argv=None):
    """Print one JSON line per unconsumed `source=auto` queue row: id, text, theme, kind,
    quote, score and listed, plus `folded` (the repeats folded into the row) and `contradicts`
    (the id and text of the row it contradicts) when the row has them. Recurrence is counted over
    the whole unconsumed queue and ledger hits are fixed at 0, so the scribe never has to compute
    a score by hand. A row is listed when it scores at least LISTED_MIN, or when it contradicts
    or is contradicted by a row the plan shows, because the user has to see both sides."""
    import argparse
    import json
    import sys
    from pathlib import Path
    scripts = Path(__file__).resolve().parents[1]
    sys.path[:0] = [str(scripts), str(scripts / "kb")]
    from kb import kb_queue

    ap = argparse.ArgumentParser(description=main.__doc__)
    ap.add_argument("--root", required=True)
    args = ap.parse_args(argv)
    rows, _skipped = kb_queue.scan(args.root)
    scores = [score(row, rows, 0) for row in rows]
    # A row a person pushed is always in the plan, whatever it would score.
    shown = {row.get("id") for row, value in zip(rows, scores)
             if value >= LISTED_MIN or _meta(row).get("source") != "auto"}
    other_side = {_linked(row) for row in rows if row.get("id") in shown}
    for row, value in zip(rows, scores):
        meta = _meta(row)
        if meta.get("source") != "auto":
            continue
        listed = row.get("id") in shown or row.get("id") in other_side or _linked(row) in shown
        print(json.dumps({
            "id": row.get("id"), "text": row.get("text"), "theme": meta.get("theme"),
            "kind": meta.get("kind"), "quote": meta.get("quote"),
            "score": round(value, 2), "listed": listed,
            **{k: meta[k] for k in ("folded", "contradicts") if meta.get(k)}}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
