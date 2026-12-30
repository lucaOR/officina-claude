"""The one-shot Haiku call the capture steps share."""
import json
import os
import shutil
import subprocess


def ask(prompt, *, timeout, runner=None):
    """The finished `claude -p` process for `prompt`, run with no tools and no saved session."""
    env = dict(os.environ, KNOWLEDGE_EXTRACT="1")
    # By full path: an npm install on Windows is claude.cmd, which a bare "claude" misses.
    return (runner or subprocess.run)(
        [shutil.which("claude") or "claude", "-p", "--model", "haiku", "--tools", "",
         "--no-session-persistence", "--strict-mcp-config"],
        input=prompt, capture_output=True, text=True, timeout=timeout, env=env, cwd="/")


def first_list(out):
    """The first JSON list in `out` that holds an object, or []."""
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


def note(log, message):
    """Pass `message` to `log`, when there is one. A failing logger is ignored."""
    if log is None:
        return
    try:
        log(message)
    except Exception:
        pass
