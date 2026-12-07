#!/usr/bin/env python3
"""Tests for the pivot-gate hook's portable parts: the direct `claude -p` call, the worker spawn
and the note-path match. Plain stdlib unittest:
    python3 plugins/session/hooks/test_pivot_gate.py
"""
import importlib.util
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location(
    "pivot_gate", Path(__file__).with_name("pivot-gate.py"))
gate = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gate)

RUN_GATE_SH = Path(__file__).with_name("pivot-gate") / "run_gate.sh"


def _tempdir() -> Path:
    """A new temp dir, deleted once this file's tests have run."""
    d = Path(tempfile.mkdtemp())
    unittest.addModuleCleanup(shutil.rmtree, d, ignore_errors=True)
    return d


def _cli_output(result: str, duration_ms: int = 4200, cost: float = 0.01) -> str:
    return json.dumps({"result": result, "duration_ms": duration_ms, "total_cost_usd": cost})


class RunCheckTest(unittest.TestCase):
    def setUp(self):
        self.note = _tempdir() / "abc.md"
        self.note.write_text("HANDOFF v1 intent=demo\nthe change\n", encoding="utf-8")
        env = {k: v for k, v in os.environ.items() if k != "PIVOT_GATE_CLAUDE_BIN"}
        env["PIVOT_GATE_CLAUDE_BIN"] = "/fake/bin/claude"
        self._env = mock.patch.dict(os.environ, env, clear=True)
        self._env.start()
        self.addCleanup(self._env.stop)

    def _run(self, stdout="", returncode=0, stderr="", side_effect=None):
        done = subprocess.CompletedProcess([], returncode, stdout=stdout, stderr=stderr)
        with mock.patch.object(gate.subprocess, "run", return_value=done,
                               side_effect=side_effect) as run:
            try:
                return gate.run_check("the intent", self.note), run
            except RuntimeError as e:
                return e, run

    def test_call_matches_the_runner(self):
        verdict, run = self._run(_cli_output('text {"verdict": "pass", "reason": "ok"} more'))
        argv = run.call_args.args[0]
        kwargs = run.call_args.kwargs
        self.assertEqual(argv[0], "/fake/bin/claude")
        self.assertEqual(argv[1:1 + len(gate.GATE_FLAGS)], gate.GATE_FLAGS)
        self.assertEqual(argv[-4:-2], ["--model", "sonnet"])
        self.assertEqual(argv[-2:], ["--system-prompt-file", str(gate.GATE_PROMPT)])
        self.assertEqual(kwargs["input"], "=== INTENT FILE ===\nthe intent\n=== PROPOSED CHANGE ===\n"
                                          "HANDOFF v1 intent=demo\nthe change\n")
        self.assertEqual(kwargs["cwd"], os.path.abspath(os.sep))
        self.assertEqual(kwargs["timeout"], gate.SAFETY_KILL)
        self.assertEqual(verdict["verdict"], "pass")
        self.assertEqual(verdict["duration_s"], 4.2)
        self.assertEqual(verdict["cost_usd"], 0.01)

    def test_gate_prompt_exists(self):
        self.assertTrue(gate.GATE_PROMPT.is_file())

    def test_cli_found_on_path_when_no_override(self):
        del os.environ["PIVOT_GATE_CLAUDE_BIN"]
        with mock.patch.object(gate.shutil, "which", return_value="C:/npm/claude.cmd") as which:
            _, run = self._run(_cli_output('{"verdict": "escalate"}'))
        which.assert_called_once_with("claude")
        self.assertEqual(run.call_args.args[0][0], "C:/npm/claude.cmd")

    def test_cli_not_on_path(self):
        del os.environ["PIVOT_GATE_CLAUDE_BIN"]
        with mock.patch.object(gate.shutil, "which", return_value=None):
            err, run = self._run()
        self.assertIsInstance(err, RuntimeError)
        self.assertTrue(str(err).startswith("missing CLI"), err)
        run.assert_not_called()

    def test_cli_cannot_start(self):
        err, _ = self._run(side_effect=FileNotFoundError(2, "No such file"))
        self.assertIsInstance(err, RuntimeError)
        self.assertTrue(str(err).startswith("missing CLI"), err)

    def test_cli_killed(self):
        err, _ = self._run(side_effect=subprocess.TimeoutExpired("claude", gate.SAFETY_KILL))
        self.assertEqual(str(err), f"killed after {gate.SAFETY_KILL}s")

    def test_nonzero_exit_reports_last_stderr_line(self):
        err, _ = self._run(returncode=1, stderr="first\nboom\n")
        self.assertEqual(str(err), "exit 1: boom")

    def test_unparseable_output(self):
        err, _ = self._run("not json")
        self.assertTrue(str(err).startswith("unparseable CLI output"), err)

    def test_no_verdict_object(self):
        err, _ = self._run(_cli_output("no braces here"))
        self.assertTrue(str(err).startswith("unparseable JSON verdict"), err)

    def test_unknown_verdict(self):
        err, _ = self._run(_cli_output('{"verdict": "maybe"}'))
        self.assertEqual(str(err), "unknown verdict 'maybe'")


class FlagsMatchRunnerTest(unittest.TestCase):
    """run_gate.sh and GATE_FLAGS make the same call; the comment in each says to keep them equal."""

    def test_same_flags(self):
        text = RUN_GATE_SH.read_text(encoding="utf-8")
        start = text.index("\nclaude ") + 1
        end = text.index("\n", text.index("--system-prompt", start))
        tokens = shlex.split(text[start:end].replace("\\\n", " ").rstrip("\\ "))
        self.assertEqual(tokens[0], "claude")
        for item in gate.GATE_FLAGS:
            self.assertIn(item, tokens)
        runner_flags = {t for t in tokens if t.startswith("--")} - {"--model", "--system-prompt"}
        self.assertEqual(runner_flags, {f for f in gate.GATE_FLAGS if f.startswith("--")})


class SpawnWorkerTest(unittest.TestCase):
    def test_worker_argv(self):
        note = Path("/x/.claude/handoff/abc.md")
        with mock.patch.object(gate, "popen_detached") as popen, \
                mock.patch.dict(os.environ, {"CLAUDE_PROJECT_DIR": "/proj"}):
            gate.spawn_worker(note)
        argv = popen.call_args.args[0]
        self.assertEqual(argv[0], sys.executable)
        self.assertEqual(Path(argv[1]).name, "pivot-gate.py")
        self.assertEqual(argv[2:], ["--worker", str(note)])
        self.assertEqual(popen.call_args.kwargs["cwd"], os.path.abspath(os.sep))
        self.assertEqual(popen.call_args.kwargs["env"]["CLAUDE_PROJECT_DIR"], str(Path("/proj")))


class NoteFromBashTest(unittest.TestCase):
    """A Bash command names the note by whatever path the platform's home has."""

    def setUp(self):
        self.handoff = _tempdir()
        self._dir = mock.patch.object(gate, "HANDOFF_DIR", self.handoff)
        self._dir.start()
        self.addCleanup(self._dir.stop)
        self.note = self.handoff / "abc.md"
        self.note.write_text("HANDOFF v1 intent=-\n", encoding="utf-8")

    def _notes(self, command: str) -> list:
        return gate.notes_from_tool({"tool_name": "Bash", "tool_input": {"command": command}})

    def test_every_home_form_matches(self):
        for cmd in ("cat > ~/.claude/handoff/abc.md <<'EOF'",
                    "cat > $HOME/.claude/handoff/abc.md",
                    "cat > /home/luca/.claude/handoff/abc.md",
                    "cat > /Users/luca/.claude/handoff/abc.md",
                    "cat > /c/Users/luca/.claude/handoff/abc.md",
                    r"Set-Content C:\Users\luca\.claude\handoff\abc.md",
                    "cat > 'C:/Users/luca/.claude/handoff/abc.md'"):
            with self.subTest(cmd=cmd):
                self.assertEqual(self._notes(cmd), [self.note])

    def test_longer_name_does_not_match(self):
        self.assertEqual(self._notes("cat ~/.claude/handoff/abc.md.bak"), [])

    def test_stale_note_is_a_read(self):
        old = time.time() - gate.BASH_FRESHNESS - 10
        os.utime(self.note, (old, old))
        self.assertEqual(self._notes("cat ~/.claude/handoff/abc.md"), [])

    def test_unknown_note_is_ignored(self):
        self.assertEqual(self._notes("cat ~/.claude/handoff/other.md"), [])


if __name__ == "__main__":
    unittest.main()
