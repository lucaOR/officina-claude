import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HOOKS = Path(__file__).resolve().parent
sys.path.insert(0, str(HOOKS.parent / "scripts"))

import testkit  # noqa: E402
from capture import run_capture  # noqa: E402

_spec = importlib.util.spec_from_file_location("capture_session_end",
                                               HOOKS / "capture-session-end.py")
hook = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hook)

PAYLOAD = {"hook_event_name": "SessionEnd", "session_id": "s1",
           "transcript_path": "/tmp/t.jsonl", "cwd": "/tmp"}


class CaptureSessionEndTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.root = testkit.make_project(
            self.base, {"r.yaml": "scope: project\ntopic: t\nrules: []\n"})
        env = {k: v for k, v in os.environ.items() if k != "KNOWLEDGE_EXTRACT"}
        env["CLAUDE_PROJECT_DIR"] = str(self.root)
        env["KNOWLEDGE_LOCAL_DIR"] = str(self.base / "local")
        patcher = mock.patch.dict(os.environ, env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self):
        self.tmp.cleanup()

    def write_config(self, mode):
        (self.root / ".claude" / "knowledge" / "config.yaml").write_text(
            f"scribe:\n  capture: {mode}\n")

    @staticmethod
    def spawned(popen):
        """Popen calls that start the runner (paths.py also shells out to git via Popen)."""
        return [c for c in popen.call_args_list
                if c.args and any(str(a).endswith("run_capture.py") for a in c.args[0])]

    def run_hook(self, payload):
        with mock.patch("sys.stdin", io.StringIO(json.dumps(payload))):
            hook.main()


class HookTest(CaptureSessionEndTest):
    def test_guard_env_exits_without_spawn(self):
        self.write_config("auto")
        with mock.patch.dict(os.environ, {"KNOWLEDGE_EXTRACT": "1"}), \
                mock.patch("subprocess.Popen") as popen:
            self.run_hook(PAYLOAD)
        self.assertEqual(self.spawned(popen), [])

    def test_scribe_agent_session_does_not_spawn(self):
        self.write_config("auto")
        for agent in ("knowledge:scribe", "scribe"):
            with mock.patch("subprocess.Popen") as popen:
                self.run_hook({**PAYLOAD, "agent_type": agent})
            self.assertEqual(self.spawned(popen), [], agent)

    def test_scribe_role_env_does_not_spawn(self):
        self.write_config("auto")
        with mock.patch.dict(os.environ, {"CLAUDE_ROLE": "scribe"}), \
                mock.patch("subprocess.Popen") as popen:
            self.run_hook(PAYLOAD)
        self.assertEqual(self.spawned(popen), [])

    def test_other_agent_type_still_spawns(self):
        self.write_config("auto")
        with mock.patch("subprocess.Popen") as popen:
            self.run_hook({**PAYLOAD, "agent_type": "other"})
        self.assertEqual(len(self.spawned(popen)), 1)

    def test_default_config_does_not_spawn(self):
        with mock.patch("subprocess.Popen") as popen:
            self.run_hook(PAYLOAD)
        self.assertEqual(self.spawned(popen), [])

    def test_capture_off_does_not_spawn(self):
        self.write_config("off")
        with mock.patch("subprocess.Popen") as popen:
            self.run_hook(PAYLOAD)
        self.assertEqual(self.spawned(popen), [])

    def test_no_knowledge_base_does_not_spawn(self):
        bare = self.base / "bare"
        bare.mkdir()
        with mock.patch.dict(os.environ, {"CLAUDE_PROJECT_DIR": str(bare)}), \
                mock.patch("subprocess.Popen") as popen:
            self.run_hook(PAYLOAD)
        self.assertEqual(self.spawned(popen), [])

    def test_bad_stdin_is_silent(self):
        with mock.patch("sys.stdin", io.StringIO("not json")), \
                mock.patch("subprocess.Popen") as popen:
            hook.main()
        self.assertEqual(self.spawned(popen), [])

    def test_auto_spawns_detached(self):
        self.write_config("auto")
        with mock.patch("subprocess.Popen") as popen:
            self.run_hook(PAYLOAD)
        calls = self.spawned(popen)
        self.assertEqual(len(calls), 1)
        if sys.platform == "win32":
            self.assertTrue(calls[0].kwargs["creationflags"] & subprocess.DETACHED_PROCESS)
        else:
            self.assertTrue(calls[0].kwargs["start_new_session"])
        cmd = calls[0].args[0]
        self.assertEqual(cmd[0], sys.executable)
        self.assertTrue(cmd[1].endswith("run_capture.py"))
        for flag, val in (("--session", "s1"), ("--transcript", "/tmp/t.jsonl"),
                          ("--mode", "auto")):
            self.assertEqual(cmd[cmd.index(flag) + 1], val)
        self.assertIn("--root", cmd)

    def test_unsafe_session_id_does_not_spawn(self):
        self.write_config("auto")
        with mock.patch("subprocess.Popen") as popen:
            self.run_hook({**PAYLOAD, "session_id": "../../x"})
        self.assertEqual(self.spawned(popen), [])

    def test_load_config_stderr_is_suppressed(self):
        import lib
        (self.root / ".claude" / "knowledge" / "config.yaml").write_text(
            "mystery: 1\nscribe:\n  capture: auto\n")
        err = io.StringIO()
        with mock.patch.object(lib, "_config_warned", False), \
                mock.patch("subprocess.Popen"), mock.patch("sys.stderr", err):
            self.run_hook(PAYLOAD)
        self.assertEqual(err.getvalue(), "")

    def test_module_guard_in_subprocess_is_silent_and_inert(self):
        self.write_config("auto")
        env = {**os.environ, "KNOWLEDGE_EXTRACT": "1"}
        proc = subprocess.run([sys.executable, str(HOOKS / "capture-session-end.py")],
                              input=json.dumps(PAYLOAD), capture_output=True, text=True,
                              env=env, cwd=self.base, timeout=30)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(proc.stdout, "")
        self.assertEqual(proc.stderr, "")
        self.assertFalse((self.base / "local" / "capture.log").exists())
        self.assertFalse((self.base / "local").exists())

    def test_popen_failure_never_raises(self):
        self.write_config("transcript")
        with mock.patch("subprocess.Popen", side_effect=OSError("boom")):
            self.run_hook(PAYLOAD)


class RunCaptureTest(CaptureSessionEndTest):
    def test_runner_failure_never_raises(self):
        self.assertEqual(run_capture.main(
            ["--session", "s", "--transcript", "/nope", "--root", str(self.root)]), 0)

    def test_pipeline_enqueues_and_passes_vocab(self):
        rows = [{"statement": "Always use X", "quote": "q" * 12, "kind": "rule",
                 "scope_guess": "project", "theme": "t"}]
        with mock.patch.object(run_capture, "prepare_input", return_value=({}, "text", "text")), \
                mock.patch.object(run_capture, "extract", return_value=rows) as ext, \
                mock.patch.object(run_capture, "enqueue", return_value=1) as enq:
            rc = run_capture.main(["--session", "s", "--transcript", "/nope",
                                   "--root", str(self.root), "--mode", "transcript"])
        self.assertEqual(rc, 0)
        ext.assert_called_once()
        self.assertIsInstance(ext.call_args.args[1], list)
        self.assertEqual(enq.call_args.args[0], rows)
        self.assertEqual(enq.call_args.args[1], "s")

    def capture(self, rows, runner):
        """Run the pipeline on fixed extractor rows, with Haiku replaced by `runner`."""
        from capture import haiku
        with mock.patch.object(run_capture, "prepare_input", return_value=({}, "text", "text")), \
                mock.patch.object(run_capture, "extract", return_value=rows), \
                mock.patch.object(haiku.subprocess, "run", side_effect=runner):
            self.assertEqual(run_capture.main(["--session", "s2", "--transcript", "/nope",
                                               "--root", str(self.root)]), 0)

    ROW = {"statement": "An icon in a row never shrinks", "quote": "q" * 12, "kind": "pitfall",
           "scope_guess": "root", "theme": "icon"}

    @staticmethod
    def says_repeat(cmd, **kw):
        if "-p" not in cmd:  # git, asked for HEAD or the project root
            return subprocess.CompletedProcess(cmd, 1, "", "")
        return subprocess.CompletedProcess(
            cmd, 0, json.dumps([{"row": "N1", "label": "repeat", "match": "Q1"}]), "")

    def test_a_repeat_is_folded_into_the_queued_row(self):
        from kb import kb_queue
        kb_queue.push("Icons keep their size in a row", root=self.root)
        self.capture([dict(self.ROW)], self.says_repeat)
        rows, _ = kb_queue.scan(self.root)
        self.assertEqual([r["text"] for r in rows], ["Icons keep their size in a row"])
        self.assertEqual(rows[0]["meta"]["folded"][0]["session"], "s2")

    def test_nothing_is_folded_while_a_kb_run_is_in_progress(self):
        # The run consumes a row by id after the user approved it, so a repeat folded into it
        # after the plan was shown would disappear unseen.
        from kb import kb_lease, kb_queue
        kb_queue.push("Icons keep their size in a row", root=self.root)
        kb_lease.acquire(self.root, "scribe")
        self.capture([dict(self.ROW)], self.says_repeat)
        rows, _ = kb_queue.scan(self.root)
        self.assertEqual(len(rows), 2)

    def test_a_failed_check_queues_the_row_and_is_logged(self):
        from kb import kb_queue
        kb_queue.push("Icons keep their size in a row", root=self.root)
        self.capture([dict(self.ROW)],
                     lambda cmd, **kw: subprocess.CompletedProcess(cmd, 7, "", "auth expired"))
        rows, _ = kb_queue.scan(self.root)
        self.assertEqual(len(rows), 2)
        self.assertIn("auth expired", (self.base / "local" / "capture.log").read_text())

    def test_user_text_is_forwarded_to_extract(self):
        with mock.patch.object(run_capture, "prepare_input",
                               return_value=({}, "text", "typed words")), \
                mock.patch.object(run_capture, "extract", return_value=[]) as ext, \
                mock.patch.object(run_capture, "enqueue", return_value=0):
            run_capture.main(["--session", "s", "--transcript", "/nope",
                              "--root", str(self.root), "--mode", "transcript"])
        self.assertEqual(ext.call_args.kwargs["user_text"], "typed words")

    def test_extractor_failure_reaches_capture_log(self):
        class Proc:
            returncode, stdout, stderr = 7, "", "auth expired"
        from capture import extract as extract_mod

        def fake_extract(text, vocab, *, user_text, log=None):
            return extract_mod.extract(text, vocab, user_text=user_text, log=log, runner=lambda *a, **k: Proc())
        with mock.patch.object(run_capture, "prepare_input", return_value=({}, "text", "text")), \
                mock.patch.object(run_capture, "extract", side_effect=fake_extract):
            run_capture.main(["--session", "s", "--transcript", "/nope",
                              "--root", str(self.root), "--mode", "transcript"])
        log = (self.base / "local" / "capture.log").read_text()
        self.assertIn("exit 7", log)
        self.assertIn("auth expired", log)

    def test_no_typed_turn_skips_extractor(self):
        with mock.patch.object(run_capture, "prepare_input", return_value=({}, "text", "")), \
                mock.patch.object(run_capture, "extract") as ext:
            rc = run_capture.main(["--session", "s", "--transcript", "/nope",
                                   "--root", str(self.root), "--mode", "transcript"])
        self.assertEqual(rc, 0)
        ext.assert_not_called()
        log = (self.base / "local" / "capture.log").read_text()
        self.assertIn("no typed user turn; extractor skipped", log)

    def test_unsafe_session_id_reads_no_handoff(self):
        with mock.patch.object(run_capture, "prepare_input") as prep:
            rc = run_capture.main(["--session", "../../x", "--transcript", "/nope",
                                   "--root", str(self.root)])
        self.assertEqual(rc, 0)
        prep.assert_not_called()

    def test_defaults_to_newest_transcript_of_project(self):
        home = self.base / "home"
        slug = re.sub(r"[^A-Za-z0-9]", "-", str(self.root))
        pdir = home / ".claude" / "projects" / slug
        pdir.mkdir(parents=True)
        old, new = pdir / "old-1.jsonl", pdir / "new_2.jsonl"
        old.write_text("{}")
        new.write_text("{}")
        os.utime(old, (1, 1))
        with mock.patch.dict(os.environ, {"HOME": str(home), "USERPROFILE": str(home)}), \
                mock.patch.object(run_capture, "prepare_input", return_value=({}, "", "")) as prep:
            rc = run_capture.main(["--root", str(self.root)])
        self.assertEqual(rc, 0)
        self.assertEqual(str(prep.call_args.args[0]), str(new))
        self.assertTrue(str(prep.call_args.args[1]).endswith("handoff/new_2.md")
                        or prep.call_args.args[1] is None)

    def _projects_dir(self, home):
        slug = re.sub(r"[^A-Za-z0-9]", "-", str(self.root))
        pdir = home / ".claude" / "projects" / slug
        pdir.mkdir(parents=True)
        return pdir

    def test_session_without_transcript_resolves_that_session_file(self):
        home = self.base / "home3"
        pdir = self._projects_dir(home)
        mine, newest = pdir / "mine-1.jsonl", pdir / "newer.jsonl"
        mine.write_text("{}")
        newest.write_text("{}")
        os.utime(mine, (1, 1))
        with mock.patch.dict(os.environ, {"HOME": str(home), "USERPROFILE": str(home)}), \
                mock.patch.object(run_capture, "prepare_input", return_value=({}, "", "")) as prep:
            rc = run_capture.main(["--session", "mine-1", "--root", str(self.root)])
        self.assertEqual(rc, 0)
        self.assertEqual(str(prep.call_args.args[0]), str(mine))

    def test_session_without_matching_file_is_logged_noop(self):
        home = self.base / "home4"
        pdir = self._projects_dir(home)
        (pdir / "other.jsonl").write_text("{}")
        with mock.patch.dict(os.environ, {"HOME": str(home), "USERPROFILE": str(home)}), \
                mock.patch.object(run_capture, "prepare_input") as prep:
            rc = run_capture.main(["--session", "gone", "--root", str(self.root)])
        self.assertEqual(rc, 0)
        prep.assert_not_called()
        self.assertIn("gone", (self.base / "local" / "capture.log").read_text())

    def test_defaults_without_any_transcript_is_quiet_noop(self):
        home = self.base / "home2"
        home.mkdir()
        with mock.patch.dict(os.environ, {"HOME": str(home), "USERPROFILE": str(home)}), \
                mock.patch.object(run_capture, "prepare_input") as prep:
            rc = run_capture.main(["--root", str(self.root)])
        self.assertEqual(rc, 0)
        prep.assert_not_called()

    def test_no_root_does_not_log_or_create_dirs(self):
        cwd = os.getcwd()
        os.chdir(self.base)
        try:
            rc = run_capture.main(["--session", "s"])
        finally:
            os.chdir(cwd)
        self.assertEqual(rc, 0)
        self.assertFalse((self.base / "local").exists())

    def test_empty_prepared_text_skips_extract(self):
        with mock.patch.object(run_capture, "prepare_input", return_value=({}, "", "")), \
                mock.patch.object(run_capture, "extract") as ext:
            rc = run_capture.main(["--session", "s", "--transcript", "/nope",
                                   "--root", str(self.root)])
        self.assertEqual(rc, 0)
        ext.assert_not_called()

    def test_exception_is_logged(self):
        with mock.patch.object(run_capture, "prepare_input", return_value=({}, "text", "text")), \
                mock.patch.object(run_capture, "extract", side_effect=RuntimeError("bad")):
            rc = run_capture.main(["--session", "s", "--transcript", "/nope",
                                   "--root", str(self.root)])
        self.assertEqual(rc, 0)
        log = self.base / "local" / "capture.log"
        self.assertIn("bad", log.read_text())


if __name__ == "__main__":
    unittest.main()
