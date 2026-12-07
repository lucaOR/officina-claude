#!/usr/bin/env python3
"""PreToolUse(Bash) hook: the recall subagent may run only `recall.py search` and `recall.py show`.

The subagent reads archived transcript text, which is untrusted (it can hold fetched web
pages), so a prose rule is not enough. Plugin agents ignore `hooks` and `permissionMode`
frontmatter and the `tools` field takes no command patterns, so the guard lives here.

The hook input carries `agent_type`, which is `session:recall` inside that subagent and absent
in the main session. Any other caller returns at once, with no output. For the recall agent the
command must be one line
`sh "<this plugin's hooks/run-py.cmd>" skills/recall/scripts/recall.py search|show <args>`,
args being plain tokens, optionally followed on a `search --stdin` line by a
`<<'RECALL_WORDINGS'` heredoc whose body runs to a final line that is exactly `RECALL_WORDINGS`.
The quoted delimiter makes the body literal, so the body may hold any text except a delimiter
line before the end. run-py.cmd is the plugin's Python launcher: it finds a working Python on
macOS, Linux and Windows, where `python3` is often the Microsoft Store alias. The script path is
fixed text relative to the plugin root, so only the launcher path needs checking.

Fail-open for everyone but the recall agent. For the recall agent any error exits 2, which blocks.
"""
import json
import os
import re
import sys

AGENT = "session:recall"
DELIM = "RECALL_WORDINGS"
LAUNCHER = os.path.join(os.path.dirname(os.path.realpath(__file__)), "run-py.cmd")
# The path takes only characters bash leaves alone inside double quotes: realpath drops `<x>/..`
# as text, so `$(…)`, backticks or `\` in the path would still match the launcher and then run.
# On Windows the path is written with forward slashes, as in `C:/Users/...`.
FIRST = re.compile(
    r'^sh "([A-Za-z0-9_.,:/+@ -]+)" skills/recall/scripts/recall\.py (search|show)'
    r'((?: [A-Za-z0-9_.=:/-]+)*)( <<\'' + DELIM + r"')?$")
REASON = "recall agent may run only recall.py search or show; this call was blocked"


def same_file(a, b):
    # normcase folds case and turns / into \\ on Windows, and changes nothing elsewhere.
    norm = lambda p: os.path.normcase(os.path.realpath(p))
    return norm(a) == norm(b)


def allowed(command):
    if command.endswith("\n"):
        command = command[:-1]
    lines = command.split("\n")
    m = FIRST.match(lines[0])
    if not m or not same_file(m.group(1), LAUNCHER):
        return False
    sub, args, heredoc = m.group(2), m.group(3).split(), m.group(4)
    if not heredoc:
        return len(lines) == 1
    if sub != "search" or not args or args[-1] != "--stdin":
        return False
    return len(lines) >= 2 and lines[-1] == DELIM and DELIM not in lines[1:-1]


def main():
    try:
        data = json.load(sys.stdin)
        agent = data.get("agent_type")
    except Exception:
        return 0
    if agent != AGENT:
        return 0
    try:
        if allowed(data["tool_input"]["command"]):
            return 0
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": REASON}}))
        return 0
    except Exception as exc:
        print("recall guard failed closed: %s" % type(exc).__name__, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
