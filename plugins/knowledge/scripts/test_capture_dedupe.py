import json
import subprocess
import unittest

from capture import dedupe


class FakeProc:
    def __init__(self, stdout, returncode=0, stderr=""):
        self.stdout = stdout
        self.returncode = returncode
        self.stderr = stderr


def new(statement, theme="t"):
    return {"statement": statement, "quote": "q" * 12, "kind": "convention",
            "scope_guess": "root", "theme": theme}


def queued(id, text, theme=None):
    return {"id": id, "text": text, "meta": {"theme": theme}}


QUEUE = [queued("id-a", "Icons keep their size in a flex row"),
         queued("id-b", "Merge a pull request by hand")]


class DedupeTest(unittest.TestCase):
    def check(self, rows, queue, answer, **kw):
        """Verdicts for `rows` when Haiku answers `answer` (a list, or raw text)."""
        self.calls, self.logged = [], []

        def runner(cmd, **k):
            self.calls.append((cmd, k))
            out = answer if isinstance(answer, str) else json.dumps(answer)
            return FakeProc(out, **kw)
        return dedupe.check(rows, queue, runner=runner, log=self.logged.append)

    def sent(self):
        return self.calls[0][1]["input"]

    def test_labels_point_at_queue_ids(self):
        out = self.check(
            [new("An icon in a flex row never shrinks"), new("Merge a pull request by itself"),
             new("Icons are blue in a row")], QUEUE,
            [{"row": "N1", "label": "repeat", "match": "Q1"},
             {"row": "N2", "label": "supersede", "match": "Q2"},
             {"row": "N3", "label": "new", "match": None}])
        self.assertEqual(out, [("repeat", "id-a"), ("supersede", "id-b"), ("new", None)])

    def test_both_sides_reach_the_model(self):
        self.check([new("An icon in a flex row\nnever shrinks")], QUEUE, [])
        self.assertIn("\nQ1: Icons keep their size in a flex row\n", self.sent())
        self.assertIn("\nN1: An icon in a flex row never shrinks\n", self.sent())

    def test_unrelated_queue_rows_are_not_sent(self):
        self.check([new("An icon in a flex row never shrinks")], QUEUE, [])
        self.assertNotIn("Merge a pull request", self.sent())

    def test_the_five_closest_rows_are_sent(self):
        queue = [queued(f"far-{i}", f"icon filler{i} padding{i} noise{i} other{i}")
                 for i in range(10)]
        queue += [queued(f"near-{i}", f"icon size row variant{i}") for i in range(5)]
        self.check([new("icon size row")], queue, [])
        body = self.sent()
        self.assertEqual([i for i in range(5) if f"variant{i}" in body], [0, 1, 2, 3, 4])
        self.assertNotIn("filler", body)

    def test_theme_helps_the_lookup(self):
        self.check([new("Keep it", theme="flex icon")],
                   [queued("x", "Never shrink", theme="icon")], [])
        self.assertIn("Never shrink", self.sent())

    def test_match_on_an_earlier_new_row_is_its_index(self):
        out = self.check([new("Alpha beta"), new("Gamma delta")], [],
                         [{"row": "N1", "label": "new", "match": None},
                          {"row": "N2", "label": "repeat", "match": "N1"}])
        self.assertEqual(out, [("new", None), ("repeat", 0)])

    def test_nothing_to_compare_makes_no_call(self):
        self.assertEqual(self.check([new("Alpha")], QUEUE, "x"), [("new", None)])
        self.assertEqual(self.calls, [])
        self.assertEqual(self.check([], QUEUE, "x"), [])
        self.assertEqual(self.calls, [])

    def test_unusable_verdicts_mean_new(self):
        rows = [new("icon row one"), new("icon row two")]
        for bad in ({"label": "repeat", "match": "Q9"}, {"label": "repeat", "match": None},
                    {"label": "repeat", "match": "N1"}, {"label": "repeat", "match": "N2"},
                    {"label": "covered", "match": "Q1"}, {"label": ["x"], "match": ["Q1"]},
                    {}):
            with self.subTest(bad=bad):
                out = self.check(rows, QUEUE, [{"row": "N1", **bad}])
                self.assertEqual(out, [("new", None), ("new", None)])

    def test_failed_check_means_all_new_and_is_logged(self):
        rows = [new("icon row one"), new("icon row two")]
        good = [{"row": "N1", "label": "repeat", "match": "Q1"}]
        self.assertEqual(self.check(rows, QUEUE, good, returncode=3, stderr="auth expired"),
                         [("new", None)] * 2)
        self.assertIn("exit 3", self.logged[0])
        self.assertIn("auth expired", self.logged[0])
        self.assertEqual(self.check(rows, QUEUE, "I cannot do that"), [("new", None)] * 2)
        self.assertEqual(len(self.logged), 1)

    def test_timeout_means_all_new_and_is_logged(self):
        def boom(cmd, **k):
            raise subprocess.TimeoutExpired(cmd, k["timeout"])
        logged = []
        self.assertEqual(dedupe.check([new("icon row")], QUEUE, runner=boom, log=logged.append),
                         [("new", None)])
        self.assertIn("TimeoutExpired", logged[0])

    def test_damaged_queue_rows_are_ignored(self):
        queue = [{"text": "icon row"}, {"id": "n", "text": 5}, {"id": "m", "text": "icon", "meta": 3}]
        out = self.check([new("icon row")], queue, [{"row": "N1", "label": "repeat", "match": "Q1"}])
        self.assertEqual(out, [("repeat", "m")])


if __name__ == "__main__":
    unittest.main()
