"""The knowledge base outside `.claude/knowledge`: `.claude/knowledge.json` names the directory
and every reader and writer of the plugin follows it."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import lib
import paths
import report
import testkit
import validate

HERE = Path(__file__).resolve().parent
HOOKS = HERE.parent / "hooks"
sys.path.insert(0, str(HERE / "seed"))
import sources  # noqa: E402

DIR = "docs/kb"
RULES = """scope: {scope}
topic: naming
rules:
  - id: {id}
    title: Name things well
    rule: Name things well.
    severity: recommended
    applies_to: {{globs: ["**/*.py"]}}
"""


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def point(root, value):
    write(Path(root) / ".claude" / "knowledge.json",
          value if isinstance(value, str) else json.dumps(value))


class _Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        env = {k: v for k, v in os.environ.items()
               if k not in ("KNOWLEDGE_LOCAL_DIR", "CLAUDE_PROJECT_DIR", "CLAUDE_ROLE")}
        patch = mock.patch.dict(os.environ, env, clear=True)
        patch.start()
        self.addCleanup(patch.stop)

    def moved(self):
        """A project whose root scope and one service both keep their rules in docs/kb. The
        service has no `.claude` directory at all."""
        root = testkit.make_project(self.base)
        point(root, {"dir": DIR})
        write(root / DIR / "naming.yaml", RULES.format(scope="project", id="root-rule"))
        write(root / "svc" / DIR / "naming.yaml", RULES.format(scope="svc", id="svc-rule"))
        write(root / "svc" / "a.py", "x = 1\n")
        return root

    def run_py(self, script, *args, root=None, stdin=""):
        env = dict(os.environ)
        if root:
            env["CLAUDE_PROJECT_DIR"] = str(root)
        return subprocess.run([sys.executable, str(script), *map(str, args)], cwd=root or self.base,
                              env=env, input=stdin, capture_output=True, text=True, timeout=60)


class TestPointer(_Base):
    def test_default_without_a_pointer(self):
        self.assertEqual(paths.kb_rel(self.base), Path(".claude/knowledge"))

    def test_pointer_names_the_directory(self):
        point(self.base, {"dir": "docs/kb/"})
        self.assertEqual(paths.kb_rel(self.base), Path(DIR))

    def test_backslashes_are_separators(self):
        point(self.base, {"dir": "docs\\kb"})
        self.assertEqual(paths.kb_rel(self.base), Path(DIR))

    def test_unusable_pointers_are_refused(self):
        for bad in ("{", "[]", "{}", {"dir": ""}, {"dir": 3}, {"dir": "."}, {"dir": "/abs"},
                    {"dir": "../out"}, {"dir": "a/../../out"}, {"dir": "C:/kb"},
                    {"dir": ".git/kb"}):
            with self.subTest(pointer=bad):
                point(self.base, bad)
                with self.assertRaises(paths.PointerError):
                    paths.kb_rel(self.base)

    def test_cli_reports_a_broken_pointer_in_one_line(self):
        point(self.base, {"dir": "../out"})
        proc = self.run_py(HERE / "validate.py", "--root", self.base)
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn(".claude/knowledge.json", proc.stderr)
        self.assertNotIn("Traceback", proc.stderr)

    def test_kb_dir_command_prints_the_directory(self):
        root = self.moved()
        proc = self.run_py(HERE / "paths.py", "kb-dir", "--root", root)
        self.assertEqual((proc.returncode, proc.stdout), (0, DIR + "\n"))


    def test_a_broken_pointer_never_starts_a_second_base(self):
        root = testkit.make_project(self.base)
        point(root, "{")
        with self.assertRaises(paths.PointerError):
            paths.local_dir(root)
        self.assertFalse((root / ".claude" / "knowledge").exists())
        proc = self.run_py(HERE / "kb" / "kb_lease.py", "--root", root, "status")
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(len(proc.stderr.splitlines()), 1, proc.stderr)


class TestReaders(_Base):
    def test_scopes_and_rules_come_from_the_moved_directory(self):
        root = self.moved()
        self.assertTrue(paths.has_knowledge(root))
        self.assertEqual(lib.scope_roots(root), [root, root / "svc"])
        self.assertEqual(report.default_roots(root), [root, root / "svc"])
        self.assertEqual({r.id for r in lib.load_all(lib.scope_roots(root))},
                         {"root-rule", "svc-rule"})
        self.assertEqual(lib.registry_root(root, "svc"), root / "svc")

    def test_config_is_read_there_and_its_defaults_name_it(self):
        root = self.moved()
        config = lib.load_config(root)
        self.assertEqual(config["scribe"]["pathspecs"], [DIR])
        self.assertIn(DIR + "/*.yaml", config["digest_trailer"])
        write(root / DIR / "config.yaml", "root_scope: platform\n")
        self.assertEqual(lib.load_config(root)["root_scope"], "platform")

    def test_queue_lives_in_the_moved_directory(self):
        root = self.moved()
        self.assertEqual(paths.local_dir(root), root / DIR / ".local")
        self.assertFalse((root / ".claude" / "knowledge").exists())

    def test_linked_worktree_uses_the_main_checkout_queue(self):
        root = self.moved()
        testkit._commit_all(root, "kb")
        wt = testkit.make_worktree(root, self.base / "wt")
        self.assertEqual(paths.local_dir(wt), root / DIR / ".local")

    def test_check_engine_loads_a_service_rule(self):
        root = self.moved()
        proc = self.run_py(HERE / "check.py", "--root", root, "--service", "svc", "a.py")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("svc-rule", proc.stdout)
        self.assertIn("root-rule", proc.stdout)

    def test_validate_sees_drift_scope_and_reach(self):
        root = self.moved()
        config = lib.load_config(root)
        roots = lib.scope_roots(root, config)
        rules = lib.load_all(roots)
        self.assertEqual(validate.unreachable_globs(rules, roots, config), [])
        self.assertEqual(validate.scope_mismatches(roots, root, config), [])
        write(root / DIR / "naming.yaml", RULES.format(scope="wrong", id="root-rule"))
        self.assertEqual(len(validate.scope_mismatches(roots, root, config)), 1)
        write(root / "svc" / DIR / "_digest.md", "stale\n")
        self.assertEqual(validate.digest_drift(roots, config),
                         [str(root / "svc" / DIR / "_digest.md")])


    def test_validate_accepts_a_service_root_alone(self):
        root = self.moved()
        write(root / "svc" / DIR / "bad.yaml",
              RULES.format(scope="wrong", id="stray"))
        proc = self.run_py(HERE / "validate.py", "--root", root, root / "svc")
        self.assertIn("ERROR scope_mismatch", proc.stdout, proc.stderr)


class TestDigest(_Base):
    def test_cli_writes_root_and_service_digests_in_place(self):
        root = self.moved()
        for scope in (root, root / "svc"):
            proc = self.run_py(HERE / "build_digest.py", "--root", scope, root=root)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            text = (scope / DIR / "_digest.md").read_text(encoding="utf-8")
            self.assertIn(f"GENERATED from {DIR}/*.yaml", text)
        config = lib.load_config(root)
        self.assertEqual(validate.digest_drift(lib.scope_roots(root, config), config), [])

    def test_cli_finds_the_pointer_from_outside_the_project(self):
        root = self.moved()
        proc = self.run_py(HERE / "build_digest.py", "--root", root / "svc")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue((root / "svc" / DIR / "_digest.md").is_file())

    def test_cli_ignores_an_unrelated_pointer_above_the_project(self):
        point(self.base, {"dir": "elsewhere"})
        root = testkit.make_project(self.base, {"naming.yaml": RULES.format(
            scope="project", id="root-rule")})
        proc = self.run_py(HERE / "build_digest.py", "--root", root)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        text = (root / ".claude" / "knowledge" / "_digest.md").read_text(encoding="utf-8")
        self.assertIn("GENERATED from .claude/knowledge/*.yaml", text)

    def test_session_start_repairs_and_names_the_moved_directory(self):
        root = self.moved()
        write(root / DIR / "_digest.md", "stale\n")
        for source in ("startup", "compact", "resume"):
            with self.subTest(source=source):
                proc = self.run_py(HOOKS / "inject-knowledge-digest.py", root=root,
                                   stdin=json.dumps({"source": source}))
                context = json.loads(proc.stdout)["hookSpecificOutput"]["additionalContext"]
                self.assertIn(DIR + "/*.yaml", context)
                self.assertNotIn(".claude/knowledge", context)
        self.assertIn("root-rule", (root / DIR / "_digest.md").read_text(encoding="utf-8"))

    def test_scribe_brief_names_the_queue(self):
        root = self.moved()
        proc = self.run_py(HOOKS / "scribe-brief.py", root=root,
                           stdin=json.dumps({"agent_type": "knowledge:scribe"}))
        context = json.loads(proc.stdout)["hookSpecificOutput"]["additionalContext"]
        self.assertIn(f"`{DIR}/.local/queue.md`", context)


class TestSeed(_Base):
    def test_sources_skip_the_moved_directory_of_every_scope(self):
        root = self.moved()
        for scope in (root, root / "svc"):
            write(scope / DIR / "_index.md", "# index\n")
        write(root / "docs" / "guide.md", "# guide\n")
        found = sources.discover(root)
        self.assertTrue(found["kb_exists"])
        self.assertEqual(found["other_markdown"], {"docs": ["docs/guide.md"]})

    def set_dir(self, root, value):
        return self.run_py(HERE / "seed" / "location.py", "--root", root, "--dir", value)

    def test_location_writes_the_pointer(self):
        root = testkit.make_project(self.base)
        proc = self.set_dir(root, "docs/kb/")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(json.loads((root / ".claude/knowledge.json").read_text()), {"dir": DIR})

    def test_location_default_needs_no_pointer(self):
        root = testkit.make_project(self.base)
        self.assertEqual(self.set_dir(root, ".claude/knowledge").returncode, 0)
        self.assertFalse((root / ".claude/knowledge.json").exists())

    def test_location_default_removes_a_pointer(self):
        root = testkit.make_project(self.base)
        self.set_dir(root, DIR)
        self.assertEqual(self.set_dir(root, ".claude/knowledge").returncode, 0)
        self.assertFalse((root / ".claude/knowledge.json").exists())

    def test_location_refuses_when_only_a_service_has_a_base(self):
        root = testkit.make_project(self.base)
        write(root / "svc/.claude/knowledge/r.yaml", RULES.format(scope="svc", id="x"))
        proc = self.set_dir(root, DIR)
        self.assertEqual(proc.returncode, 1)
        self.assertIn("svc/.claude/knowledge", proc.stderr)

    def test_location_refuses_to_leave_an_existing_base_behind(self):
        root = testkit.make_project(self.base, {"r.yaml": "scope: project\n"})
        proc = self.set_dir(root, DIR)
        self.assertEqual(proc.returncode, 1)
        self.assertIn("git mv", proc.stderr)
        self.assertFalse((root / ".claude/knowledge.json").exists())

    def test_location_refuses_a_directory_outside_the_project(self):
        root = testkit.make_project(self.base)
        self.assertEqual(self.set_dir(root, "../out").returncode, 1)
        self.assertFalse((root / ".claude/knowledge.json").exists())

    def test_config_write_edits_the_moved_config(self):
        root = self.moved()
        proc = self.run_py(HERE / "seed" / "config_write.py", "--root", root, "--commit", "stage")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(lib.load_config(root)["scribe"]["commit"], "stage")
        self.assertTrue((root / DIR / "config.yaml").is_file())


if __name__ == "__main__":
    unittest.main()
