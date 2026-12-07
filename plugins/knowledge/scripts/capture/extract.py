"""Run the Haiku extractor over prepared text and keep only verifiable rows."""
import json
import os
import shutil
import subprocess
from pathlib import Path

MAX_ROWS = 6
MAX_INPUT_CHARS = 30000
MIN_QUOTE = 10
TIMEOUT = 150
KEYS = ("statement", "quote", "kind", "scope_guess", "theme")
PROMPT = Path(__file__).with_name("prompt.txt")


def _norm(s):
    return " ".join(s.split())


def _first_list(out):
    dec = json.JSONDecoder()
    i = out.find("[")
    while i != -1:
        try:
            val, _ = dec.raw_decode(out, i)
        except ValueError:
            val = None
        if isinstance(val, list) and any(isinstance(v, dict) for v in val):
            return val
        i = out.find("[", i + 1)
    return []


def _note(log, message):
    if log is None:
        return
    try:
        log(message)
    except Exception:
        pass


def extract(text, vocab, *, user_text, runner=subprocess.run, log=None):
    """Rows the extractor found. Returns [] on any failure; `log(message)` says why."""
    try:
        if len(text) > MAX_INPUT_CHARS:
            text = text[-MAX_INPUT_CHARS:]
            text = text.split("\n", 1)[1] if "\n" in text else text
        stdin = (PROMPT.read_text(encoding="utf-8").rstrip("\n") + "\nKNOWN THEMES: "
                 + ", ".join(vocab) + "\n" + text)
        env = dict(os.environ, KNOWLEDGE_EXTRACT="1")
        # By full path: an npm install on Windows is claude.cmd, which a bare "claude" misses.
        proc = runner([shutil.which("claude") or "claude", "-p", "--model", "haiku", "--tools", "",
                       "--no-session-persistence", "--strict-mcp-config"],
                      input=stdin, capture_output=True, text=True,
                      timeout=TIMEOUT, env=env, cwd="/")
        if proc.returncode != 0:
            _note(log, f"extractor failed: exit {proc.returncode}: "
                       f"{(proc.stderr or '')[:200]!r}")
            return []
        source = _norm(text)
        typed = _norm(user_text)
        rows, not_typed = [], 0
        for r in _first_list(proc.stdout):
            if not isinstance(r, dict) or not all(isinstance(r.get(k), str) for k in KEYS):
                continue
            q = _norm(r["quote"])
            if q.startswith("USER:"):
                q = q[len("USER:"):].lstrip()
            if len(q) >= MIN_QUOTE and q in source:
                if q in typed:
                    rows.append({k: r[k] for k in KEYS})
                else:
                    not_typed += 1
        if not_typed:
            _note(log, f"extractor: dropped {not_typed} row(s) whose quote is not in a user turn")
        return rows[:MAX_ROWS]
    except Exception as exc:
        _note(log, f"extractor failed: {type(exc).__name__}: {str(exc)[:200]}")
        return []
