import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from capture import enqueue
from kb import kb_queue


def _tempdir() -> Path:
    """A new temp dir, deleted once this file's tests have run."""
    d = Path(tempfile.mkdtemp())
    unittest.addModuleCleanup(shutil.rmtree, d, ignore_errors=True)
    return d


def row(statement, theme, **kw):
    r = {"statement": statement, "quote": "q" * 12, "kind": "convention",
         "scope_guess": "root", "theme": theme}
    r.update(kw)
    return r


def make_repo() -> Path:
    root = _tempdir()
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    return root


class TestEnqueue(unittest.TestCase):
    def setUp(self):
        self.root = make_repo()

    def test_cap_and_dedupe(self):
        rows = [row(f"s{i}", "th") for i in range(8)] + [row("s0", "th")]
        self.assertEqual(enqueue.enqueue(rows, "sess1", self.root, cap=6), 6)
        # normalised duplicate of an already queued statement
        self.assertEqual(enqueue.enqueue([row("S0 ", "th")], "sess2", self.root), 0)

    def test_meta_written(self):
        enqueue.enqueue([row("Use  shrink-0", "flex")], "sess1", self.root)
        rec = kb_queue.read_unconsumed(self.root)[0]
        self.assertEqual(rec["text"], "Use shrink-0")
        self.assertEqual(rec["pusher"], "auto-capture")
        self.assertEqual(rec["meta"], {
            "source": "auto", "session": "sess1", "theme": "flex",
            "scope_guess": "root", "kind": "convention", "quote": "q" * 12})

    def test_dedupe_against_consumed_row(self):
        kb_queue.push("already done", root=self.root)
        path = kb_queue.queue_file_path(self.root)
        rec = json.loads(path.read_text())
        rec["consumed"] = True
        path.write_text(json.dumps(rec) + "\n")
        self.assertEqual(enqueue.enqueue([row("Already  Done", "t")], "s", self.root), 0)

    def rows(self):
        return kb_queue.read_unconsumed(self.root)

    def test_repeat_is_folded_with_its_text_and_session(self):
        enqueue.enqueue([row("Icons keep their size", "flex")], "s1", self.root)
        target = self.rows()[0]["id"]
        n = enqueue.enqueue([row("Never let an icon shrink", "icons", kind="user-ruling")], "s2",
                            self.root, verdicts=[("repeat", target)])
        self.assertEqual(n, 0)
        rows = self.rows()
        self.assertEqual([r["text"] for r in rows], ["Icons keep their size"])
        entry = rows[0]["meta"]["folded"][0]
        self.assertTrue(entry.pop("ts"))
        self.assertEqual(entry, {"text": "Never let an icon shrink", "session": "s2",
                                 "theme": "icons", "scope_guess": "root", "kind": "user-ruling",
                                 "quote": "q" * 12})

    def test_repeat_of_a_drained_row_is_queued_as_new(self):
        n = enqueue.enqueue([row("Rule", "t")], "s2", self.root, verdicts=[("repeat", "gone")])
        self.assertEqual(n, 1)
        self.assertEqual(self.rows()[0]["text"], "Rule")
        self.assertNotIn("contradicts", self.rows()[0]["meta"])

    def test_contradiction_is_a_separate_row_linked_by_id_and_text(self):
        enqueue.enqueue([row("Merge by hand", "pr")], "s1", self.root)
        target = self.rows()[0]["id"]
        n = enqueue.enqueue([row("Merge by itself", "pr")], "s2", self.root,
                            verdicts=[("supersede", target)])
        self.assertEqual(n, 1)
        old, new = self.rows()
        self.assertEqual(old["text"], "Merge by hand")
        self.assertEqual(new["text"], "Merge by itself")
        self.assertEqual(new["meta"]["contradicts"], {"id": target, "text": "Merge by hand"})

    def test_contradiction_of_a_drained_row_is_queued_without_a_link(self):
        enqueue.enqueue([row("Merge by itself", "pr")], "s2", self.root,
                        verdicts=[("supersede", "gone")])
        self.assertNotIn("contradicts", self.rows()[0]["meta"])

    def test_match_on_an_earlier_row_of_the_same_capture(self):
        enqueue.enqueue([row("A", "t"), row("A again", "t"), row("Not A", "t")], "s1", self.root,
                        verdicts=[("new", None), ("repeat", 0), ("supersede", 1)])
        a, not_a = self.rows()
        self.assertEqual([f["text"] for f in a["meta"]["folded"]], ["A again"])
        self.assertEqual(not_a["meta"]["contradicts"], {"id": a["id"], "text": "A"})

    def test_same_words_from_another_session_are_folded(self):
        enqueue.enqueue([row("Use X", "t")], "s1", self.root)
        enqueue.enqueue([row("use  x", "t")], "s2", self.root)
        rows = self.rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual([f["session"] for f in rows[0]["meta"]["folded"]], ["s2"])

    def test_same_words_from_a_recorded_session_are_skipped(self):
        enqueue.enqueue([row("Use X", "t")], "s1", self.root)
        for session in ("s1", "s2", "s2"):
            enqueue.enqueue([row("use x", "t")], session, self.root)
        self.assertEqual([f["session"] for f in self.rows()[0]["meta"]["folded"]], ["s2"])

    def test_same_words_as_a_folded_text_join_the_same_row(self):
        enqueue.enqueue([row("Use X", "t")], "s1", self.root)
        enqueue.enqueue([row("X it is", "t")], "s2", self.root,
                        verdicts=[("repeat", self.rows()[0]["id"])])
        enqueue.enqueue([row("X it is", "t")], "s3", self.root)
        rows = self.rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual([f["session"] for f in rows[0]["meta"]["folded"]], ["s2", "s3"])

    def test_damaged_and_consumed_queue_lines_are_no_target(self):
        path = kb_queue.queue_file_path(self.root)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(json.dumps(r) + "\n" for r in (
            {"id": "old", "text": "Use X", "consumed": True},
            {"id": ["bad"], "text": "Use Y"},
            {"id": "h", "text": "Use Z", "meta": {"folded": ["bad"]}})))
        n = enqueue.enqueue([row("use x", "t"), row("Never X", "t")], "s1", self.root,
                            verdicts=[("new", None), ("supersede", 0)])
        self.assertEqual(n, 1)
        self.assertNotIn("contradicts", self.rows()[-1]["meta"])


if __name__ == "__main__":
    unittest.main()
